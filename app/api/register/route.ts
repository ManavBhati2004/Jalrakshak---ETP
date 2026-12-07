import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { FieldValue, type Firestore } from "firebase-admin/firestore";
import { AdminNotConfigured, adminServices } from "@/lib/server/firebase-admin";
import { validateSelfRegistration } from "@/lib/data/self-registration";
import { buildNewUnit, buildNewUnitSlice } from "@/lib/data/unit-records";
import { nextIndustryId } from "@/lib/utils";

export const runtime = "nodejs";

const fail = (status: number, error: string, field?: string) => NextResponse.json({ ok: false, error, field }, { status });

/** How many times a unit id taken by someone else in the meantime is counted again. */
const ID_ATTEMPTS = 5;

/**
 * Sign-up attempts allowed from one network address per hour: plenty for a factory office, a brake on
 * a script. Logins made here with the Admin SDK skip Firebase's own sign-up throttling, and each
 * attempt reads and writes Firestore, so without this a script could flood the Monitoring Body's list
 * and use up the project's daily quota for everyone.
 */
const ATTEMPTS_PER_HOUR = 5;
const HOUR_MS = 60 * 60 * 1000;

/** The caller's address. On Vercel both headers are set by the platform, never taken from the client. */
const clientAddress = (req: Request) =>
  req.headers.get("x-real-ip")?.trim() || req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";

/**
 * Count one attempt for this address; false once it has used up the hour. Kept in `signupThrottle`,
 * which no rule opens to a browser (so no one can reset their own count), under a hash of the address
 * rather than the address itself.
 */
async function allowAttempt(db: Firestore, address: string): Promise<boolean> {
  const ref = db.doc(`signupThrottle/${createHash("sha256").update(address).digest("hex").slice(0, 40)}`);
  return db.runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const now = Date.now();
    const windowStart = Number(snap.get("windowStart") ?? 0);
    const fresh = !snap.exists || now - windowStart >= HOUR_MS;
    const count = fresh ? 0 : Number(snap.get("count") ?? 0);
    if (count >= ATTEMPTS_PER_HOUR) return false;
    tx.set(ref, { windowStart: fresh ? now : windowStart, count: count + 1, lastAt: FieldValue.serverTimestamp() });
    return true;
  });
}

/** Firestore's "already exists": a document `create` found one there. */
const alreadyExists = (e: unknown) => {
  const err = e as { code?: unknown; message?: unknown };
  return err?.code === 6 || err?.code === "already-exists" || /ALREADY_EXISTS/.test(String(err?.message ?? ""));
};

/**
 * In ONE transaction: the next unit id after every unit and every deleted id, the unit (never over
 * an existing document - `create` refuses), the login's profile linked to it, and the registration
 * recorded as SUBMITTED. That record is what the Monitoring Body decides on; without it a unit
 * could make itself look approved by editing its own status.
 */
async function createSelfRegisteredUnit(db: Firestore, who: { uid: string; name: string; email: string }): Promise<string> {
  // Ids a `create` found taken: the next attempt starts after them, so one blocked id never blocks every sign-up.
  const taken: string[] = [];
  for (let attempt = 1; ; attempt++) {
    let tried = "";
    try {
      return await db.runTransaction(async (tx) => {
        // Ids only (select() with no fields): never the units' data.
        const units = await tx.get(db.collection("industries").select());
        const retired = await tx.get(db.collection("retiredUnits").select());
        const id = nextIndustryId([...units.docs.map((d) => d.id), ...retired.docs.map((d) => d.id), ...taken]);
        tried = id;
        const now = new Date();
        const slice = buildNewUnitSlice(buildNewUnit(id, { name: who.name, email: who.email }, now.toISOString()));
        tx.create(db.doc(`industries/${id}`), { json: JSON.stringify(slice), industryId: id, updatedAt: now.getTime(), ownerUid: who.uid });
        tx.create(db.doc(`users/${who.uid}`), { name: who.name, email: who.email, role: "etp", industryId: id });
        tx.create(db.doc(`registrationReviews/${id}`), { status: "SUBMITTED", remark: "", at: FieldValue.serverTimestamp(), byUid: who.uid, byEmail: who.email });
        return id;
      });
    } catch (e) {
      if (alreadyExists(e) && attempt < ID_ATTEMPTS) {
        if (tried) taken.push(tried); // taken meanwhile, or blocked by a stray record: count again, past it
        continue;
      }
      throw e;
    }
  }
}

/**
 * POST { name, email, password } - a factory registers itself with only its name, its Gmail ID and
 * a password, then signs in and can file its daily logbook at once. Everything else about the unit
 * it completes later, on My Registration.
 *
 * This runs on the server, with the Admin SDK, because a browser cannot safely choose a unit id:
 * only the server sees every unit and every deleted id (see the industries rules). If any step after
 * the login is created fails, the login is removed again, so the Gmail ID can simply be retried.
 */
export async function POST(req: Request) {
  let svc: ReturnType<typeof adminServices>;
  try {
    svc = adminServices();
  } catch (e) {
    if (e instanceof AdminNotConfigured) return fail(503, "Registration is not available on this site yet.");
    throw e;
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return fail(400, "Bad request.");
  }
  const check = validateSelfRegistration(body && typeof body === "object" ? (body as Record<string, unknown>) : {});
  if (!check.ok) {
    const [field, error] = Object.entries(check.errors)[0] as [string, string];
    return fail(400, error, field);
  }
  const { name, email, password } = check.value;

  try {
    if (!(await allowAttempt(svc.db, clientAddress(req)))) {
      return fail(429, "Too many registrations from this network. Try again in an hour.");
    }
  } catch {
    return fail(500, "Could not register. Try again.");
  }

  let uid: string;
  try {
    uid = (await svc.auth.createUser({ email, password, displayName: name })).uid;
  } catch (e) {
    const code = (e as { code?: string }).code ?? "";
    if (code === "auth/email-already-exists") return fail(409, "This Gmail ID is already registered. Sign in instead.", "email");
    if (code === "auth/invalid-email") return fail(400, "Use a Gmail address, ending in @gmail.com", "email");
    if (code === "auth/invalid-password") return fail(400, "The password does not meet the password rules.", "password");
    return fail(500, "Could not register. Try again.");
  }

  try {
    const industryId = await createSelfRegisteredUnit(svc.db, { uid, name, email });
    return NextResponse.json({ ok: true, industryId });
  } catch {
    await svc.auth.deleteUser(uid).catch(() => {});
    return fail(500, "Could not register. Try again.");
  }
}

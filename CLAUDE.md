# CLAUDE.md — JalRakshak ETP project guide

Authoritative guide for working in this repo. Read this first. Written at commit `8c5c6ec` (per-tenant Firestore era) and kept current with each version since (see Versions & rollback); last updated for v52 (Dec 2026).

## What this is

**RSPCB JalRakshak — ETP** is a smart wastewater-monitoring & compliance platform for **individual Effluent Treatment Plant (ETP)** textile units in the Balotra cluster, for the Rajasthan State Pollution Control Board (RSPCB). It is a **client-first Next.js app** that talks **directly to Firebase Auth + Firestore** from the browser, with two small server routes for what a browser cannot do safely (see below). Presentation-grade, but with a real backend and real per-tenant access control.

Two user roles:
- **`monitoring-admin`** — the RSPCB regulator ("Monitoring Body"); sees/administers **every** ETP unit.
- **`etp`** — an industry operating its own ETP; sees **only its own** unit. Registered by the Monitoring Body, or registers itself at `/register` with only its factory name, Gmail ID and a password (v52), then completes its details on My Registration.

## Commands

```bash
pnpm install
pnpm dev      # next dev (Turbopack) → http://localhost:3000
pnpm build    # next build (Turbopack) — must pass; ESLint runs and unused vars FAIL the build
pnpm start    # serve the production build
pnpm lint     # eslint
```
- Package manager is **pnpm** on **Windows**. The Bash tool here is Git Bash; a PowerShell tool is also available.
- Next.js **16.2.9** uses **Turbopack** for both dev and build. `--no-turbopack` / `NEXT_DISABLE_TURBOPACK` do NOT work in this version. Consequence: **no post-processing** (EffectComposer/bloom) in the 3D scene — realism is done with geometry/lighting/shadows only.

## Tech stack

Next.js 16 (App Router) · React 19 · TypeScript · Tailwind CSS v4 · shadcn/ui on the unified `radix-ui` package + `cva` · **Firebase 12** (Auth email/password + Firestore) · **Zustand 5** (persist) · Three.js 0.184 + @react-three/fiber 9 + @react-three/drei 10 (only `Html` used) · GSAP · Framer Motion · TanStack Table · React Hook Form + Zod · Lucide · Sonner (toasts) · Recharts (installed but the wrappers are currently unused).

## Architecture (read this before any data change)

### Client-first, Firebase-backed
`lib/firebase.ts` initializes the client SDK from `NEXT_PUBLIC_FIREBASE_*` env vars with the **real public web config hardcoded as fallback**. The Firebase web API key is committed on purpose — it is public by design; **`firestore.rules` is the security boundary** for everything the browser does.

Two server routes use the Firebase Admin SDK (`lib/server/firebase-admin.ts`), which bypasses the rules, so each checks everything itself:
- `app/api/admin/unit-password` (v47): the Monitoring Body resets a unit login's password (caller's ID token must be a `monitoring-admin`).
- `app/api/register` (v52): a factory registers itself. Public, so it validates every input (`lib/data/self-registration.ts`, Gmail only), allows 5 attempts per network address per hour (`signupThrottle/{sha256(ip)}`, a collection no rule opens to browsers), and in ONE transaction allocates the next `IND-###` after every unit and retired id, `create`s the unit (never over an existing one), the linked `etp` profile and a SUBMITTED `registrationReviews` record. If that fails, the new Auth user is deleted.
- Both need `FIREBASE_SERVICE_ACCOUNT` (the key's JSON, or base64) in the Vercel project's env; **never in the repo**. Set on the psi project; NOT on `jalrakshak-etp.vercel.app`, where both routes answer 503 ("not available on this site yet"). Locally they run against the emulators with no key (`FIREBASE_AUTH_EMULATOR_HOST` + `FIRESTORE_EMULATOR_HOST`).

### Three Zustand stores
- **`useAuthStore`** (`lib/store/auth.ts`) — session: `uid, role, industryId, isAuthed, authReady`. `setSession` is called by the Firebase auth listener (authoritative). `login()` is an optimistic post-signin set. `logout()` signs out + resets data (guarded so it doesn't persist).
- **`useDataStore`** (`lib/store/data.ts`) — the domain data + all mutating actions. State is **six flat arrays**: `industries, readings, etpEntries, approvals, alerts, compliance`. Persisted via a **custom Firestore adapter** (not localStorage), `name: "jalrakshak-data"`, `version: 4`, `skipHydration: true`.
- **`useUIStore`** (`lib/store/ui.ts`) — sidebar/nav prefs, **localStorage only** (`jalrakshak-etp-ui`), unrelated to auth/Firestore.
- **`useAccountsStore`** (`lib/store/accounts.ts`) — `signup()` / `authenticate()` wrapping Firebase Auth + the `users/{uid}` profile.

### The per-tenant data model (THE key concept)
The dataset used to live in one shared doc (`state/app`) any signed-in user could overwrite — a broken-access-control + cross-tenant PII hole. It is now **sharded into one document per industry: `industries/{industryId}`**, each holding that unit's slice serialized as a `json` string plus structured `industryId` + `ownerUid` fields the rules scope on. Profiles live in **`users/{uid}`** (`{name, email, role, industryId}`).

**`lib/data/firestore-storage.ts` is the sole bridge** between the flat store and the sharded docs. The store's actions never change shape — this file shards on write and merges on read:
- `shardByIndustry(data)` / `mergeSlices(slices)` — split flat arrays into per-industry `IndustrySlice`s and back. (Alerts with a null `industryId` are intentionally dropped so a system alert can't leak into a tenant doc.)
- `writeSlice(id, slice, ownerUid?)` — write `industries/{id}` (`setDoc merge`); dedups by exact JSON; passing `ownerUid` forces the write and stamps ownership (used once at self-registration).
- `firestoreStorage.setItem` — the write path: bails if `remoteApply.active` or `!syncContext.ready`; shards; writes only docs the caller may write (`role === "monitoring-admin" || id === industryId`).
- `loadAllIndustries()` / `loadOneIndustry(id)` — role-scoped reads; prime the dedup cache so a later reconcile only writes changed docs (never clobbers untouched tenants).
- `subscribeAll()` / `subscribeOne(id)` — live `onSnapshot`; ignore echoes of our own writes via `lastWriteAt` vs the doc's `updatedAt`.
- `seedIndustries(seed)` — regulator-only bootstrap. `writeOwnedIndustry(...)` — operator self-registration write.
- Coordination globals: **`remoteApply`** (when true, `setItem` no-ops — set while applying a remote snapshot or resetting on logout, so those never persist/clobber), **`syncContext`** (`{uid, role, industryId, ready}` — `setItem` refuses to write until `ready`), **`lastWriteAt`** (echo/stale suppression).

### Hydration flow (`components/shared/store-hydrator.tsx`)
Headless (renders `null`), the **only** driver of data-store hydration. On `onAuthStateChanged`:
1. No user → clear session, null `syncContext`, `resetSyncCaches()`, apply `emptyData()`.
2. User → read `users/{uid}` for `role`+`industryId` (missing/broken profile → least-privilege `etp`, no industry). `setSession(...)`. Set `syncContext` with `ready:false` (suppress writes during load).
3. Load the authorized slice: **admin** → `loadAllIndustries()` (+ first-run `seedIndustries(buildSeedState())` if the collection is empty) + `subscribeAll`; **operator with industryId** → `loadOneIndustry()` + `subscribeOne`; **authed but unbound** (mid self-registration) → `emptyData()`.
4. `syncContext.ready = true`. Remote applies go through `applyData()` which wraps `setState` in `remoteApply` so they aren't re-persisted.

### Security model (`firestore.rules` — the real enforcement)
- `users/{uid}`: read/update your own only; **create forces `role == 'etp'`** and **update keeps role immutable** → clients cannot self-assign `monitoring-admin` (regulators are provisioned out-of-band via console/Admin SDK).
- `industries/{id}`: **read** = `isAdmin() || ownsIndustry(id)`; **create** = Monitoring Body only, never a retired id (a factory's own unit is created by `app/api/register` with the Admin SDK); **update** = admin, or the owner (matched by profile `industryId` or the `ownerUid` stamp) - the owner may rewrite its whole `json`, so nothing it must not decide may live there; **delete** = admin only, in the batch that retires the id. Everything else denied.
- Client-side scoping (`firestoreStorage` write filter, `StoreHydrator` role-scoped load, `canAccessPath`/nav `roles`) **mirrors** the rules for UX but is **not** the boundary — the rules are.
- `registrationDrafts/{id}` (v49): unfinished unit registrations, **Monitoring Body only**, shared by all officers. The form keys are whitelisted in `draftDataOk` (no `password`, ever; a vitest keeps the list in step with `REGISTRATION_FIELDS`), and `rev` must step by one per save, so a stale copy is refused.
- `registrationReviews/{industryId}` (v49): the latest registration decision, SUBMITTED → APPROVED / REJECTED (remark required) and REJECTED → SUBMITTED. Monitoring Body decides, the owning unit may read; deleted only in the same batch as its unit. A unit with no record is Submitted while `status == "pending"`, else Approved - which a unit could fake by editing its own `status`, so every new unit (either path) gets its record in the same transaction that creates it. v52: the owning unit may move its own record REJECTED → SUBMITTED, with no remark, stamped as itself - nothing else.
- `signupThrottle/{hash}` (v52): written only by `app/api/register`; no rule matches it, so no browser can read or reset a count.

### Registration (v49, v52)
- The registration form (`components/dashboard/registration-form.tsx`) runs in four modes: the Monitoring Body's new, `?draft=<id>` and edit (`/dashboard/industries/[id]/edit`), and the factory's own `self` (`/dashboard/registration`, My Registration, v52: saves whatever is filled in if valid; no login fields; no MIS-ID uniqueness check, the officer sees duplicates). Edits save only changed fields, refused if one changed elsewhere since opening. All checks live in the pure `lib/data/registration.ts` (`validateRegistration`, `registrationCompleteness`); Firestore calls in `lib/data/registration-ops.ts`.
- **New units are created only with `create` semantics:** the officer's form through `createRegisteredUnit` → `createUnitIfFree` (`lib/data/tenant-tx.ts`: a transaction that takes the next FREE id, writes the SUBMITTED record with it, installs it via `applyCommittedSlice`); a factory through `app/api/register`. Both build the records with `lib/data/unit-records.ts`. Never write a new unit through the store's persistence (`writeSlice` merges over whatever is there).
- **Sludge & MEE Salt authorizations (v52):** each is quantity + unit (KG/MT) + period (Per Day / Per Annum), stored separately: sludge in the long-standing trio `authorisedSourceQuantity` / `authorisedSourceUnit` / `authorisedQuantityKg` plus `authorisedPeriod` (absent = Per Annum: units saved before v52 had a per-year figure); salt in `saltAuthorised{Quantity,Unit,Kg,Period}`. Read them through `sludgeAuthorisation` / `saltAuthorisation`, show them with `formatAuthorisation` ("1.5 MT / Per Annum"; `lib/data/etp-calc.ts`). The 80% sludge warning compares against a **per-annum** figure only (`sludgeUsageLimitKg`); a per-day one is never multiplied up. The v49 per-day sludge fields (`authorisedPerDay*`, 16 live units) are legacy: never written any more, shown as a note (`legacySludgePerDay`). Drafts saved before v52 hold `authorisedPerYear*` / `authorisedPerDay*` keys: `normalizeRegistrationValues` converts them, and the rules still accept them (`LEGACY_DRAFT_KEYS`).
- **Complete** (`registrationCompleteness`, informational only - never blocks the logbook, saving, or a decision) = every detail the form requires + both authorizations + the CTE, CTO and Authorization PDFs (`docs/{type}.complete`). A submitted registration that lacks something shows as Incomplete; the officer may still approve it (the decision block lists what is missing). The officer's form requires the sludge figure but not salt, so any existing unit can still be edited. A factory's edits never change its decision (an approved registration stays approved).
- Leaving a dirty form asks first (`lib/hooks/use-unsaved-changes-guard.ts`; code-started navigation goes through `guardedNavigate`), and a per-tab recovery copy (`lib/data/registration-recovery.ts`, never the password) covers browser Back.
- The dashboard's `AnimatePresence` page transition mounts each new page twice (~0.3 s apart): keep deep-link state such as `?focus=` in the URL rather than reading it once and clearing it.

## Directory & file map

```
app/                              Next.js App Router
  layout.tsx                      root layout: fonts, metadata (favicon = /rspcb-logo.jpeg),
                                  <StoreHydrator/> + <Providers/> + <DevWatermark/> + <Toaster/>
  globals.css                     Tailwind v4 + 3 palettes: :root light (marketing/auth),
                                  .dark (deep-slate, unused on dashboard), .theme-dash (light indigo — the dashboard)
  page.tsx                        "/" → <LandingExperience/> (3D scroll landing)
  login/page.tsx                  "/login" sign-in ONLY (show-pw; demo accounts shown)
  register/page.tsx               "/register" a factory registers itself: name, Gmail ID, password (v52)
  api/register/route.ts           POST: creates the factory's login, unit, profile and SUBMITTED record (Admin SDK, rate-limited)
  api/admin/unit-password/route.ts POST: the Monitoring Body resets a unit's password (Admin SDK)
  dashboard/
    layout.tsx                    wraps children in .theme-dash → <DashboardShell/>
    page.tsx                      "/dashboard" role split: admin→<AdminOverview/>, etp→<EtpOverview/>
    etp-entry/page.tsx            ETP-only: daily water-balance form (validation rules below)
    etp/page.tsx                  admin: ETP units master/detail
    industries/page.tsx           admin: registry table + dialog (registration status, approve/reject, drafts)
    industries/register/page.tsx  admin: registration form (new, or ?draft=<id>)
    industries/[id]/edit/page.tsx admin: edit a registered unit with the same form
    profile/page.tsx              both: own profile (officer: Edit Profile → Save Changes / Cancel)
    registration/page.tsx         etp: My Registration - status, what is missing, the form (`self`), documents
    approvals/page.tsx            admin: approve/reject workflow
    alerts/page.tsx               admin: ack/resolve alerts
    compliance/page.tsx           admin: scorecards
    reports/page.tsx              admin (URL-only, no sidebar): 7 CSV exports
    settings/page.tsx             both (URL-only): prefs + reset demo data
components/
  shared/store-hydrator.tsx       Firebase→store bridge (role-scoped load; see Architecture)
  shared/{logo,digital-hammer-logo,dev-watermark,status-badge,icon,section-reveal,animated-counter}.tsx
  providers.tsx                   MotionConfig + Radix TooltipProvider
  dashboard/dashboard-shell.tsx   auth gate (authReady + canAccessPath), sidebar+topbar+animated main
  dashboard/{sidebar,topbar,page-header,metric-card}.tsx
  dashboard/admin-overview.tsx    regulator home (metrics, aggregate pipeline, panels)
  dashboard/etp-overview.tsx      operator home (compliance, today-vs-yesterday intake, history)
  dashboard/{reports-panel,pipeline-flow,data-table,approval-timeline}.tsx
  landing/landing-experience.tsx  scroll orchestrator; lazy-loads RiverScene, static fallback
  landing/{scroll-overlay,static-hero-background,site-header,site-footer}.tsx
  landing/home/{home-content,hero-section,about-slideshow,contact-section}.tsx
  three/river-scene.tsx           R3F <Canvas> + CameraRig (shadows on)
  three/scene-environment.tsx     the diorama: Atmosphere, Sun, Land, Factory, Pipeline, Trees, Fish
  three/water-plane.tsx           GLSL river plane
  three/shaders/water.ts          water vertex/fragment shaders
  three/types.ts                  TransitionRef = ref<{value:number}> (0→1 scroll driver)
  charts/index.tsx                Recharts wrappers — UNUSED (dead)
  ui/*                            shadcn primitives; MANY unused (see Dead code)
lib/
  firebase.ts                     Firebase init + public config fallback
  store/{auth,data,ui,accounts}.ts   Zustand stores (see Architecture)
  data/firestore-storage.ts       per-tenant shard/merge/sync bridge (THE key file)
  data/seed.ts                    deterministic mock-data generator (mulberry32 PRNG; DEMO_TODAY 2026-06-20)
  data/etp-flow.ts                buildEtpStageFlow/buildEtpFlow — pipeline node builders
  data/registration.ts            the registration form's pure core: fields, validation, completeness, CSV
  data/registration-ops.ts        drafts, decisions, createRegisteredUnit, the factory's own save / send-back
  data/self-registration.ts       the sign-up checks shared by /register and app/api/register
  data/unit-records.ts            buildNewUnit / buildNewUnitSlice: a new unit's records (both creation paths)
  data/tenant-tx.ts               patchTenantSlice (per-unit transaction) and createUnitIfFree
  server/firebase-admin.ts        Admin SDK for the two server routes (FIREBASE_SERVICE_ACCOUNT, or the emulators)
  types.ts                        all domain types (Industry, EtpEntry, FlowMeterReading, Approval, Alert, ...)
  constants.ts                    ROLES, DASHBOARD_NAV, canAccessPath, ALERT_META, COMPLIANCE thresholds
  utils.ts                        cn, formatNumber, displayUnit (KL→m³), formatKLD, toCSV (injection-hardened)
  hooks/{use-hydrated,use-capabilities}.ts   client hydration + device (WebGL/reduced-motion) hooks
  hooks/use-registration-progress.ts   the factory's own decision + documents (live); every unit's documents on file (officer list)
components/dashboard/{authorization-details,registration-status}.tsx   the Sludge/MEE Salt cards; the factory's status card, banner and the missing-items checklist
data/industries.json             seed source: 2 units (IND-019, IND-020), full capacities + PII
firestore.rules                  per-tenant isolation (the security boundary)
firebase.json / firestore.indexes.json / .firebaserc   Firebase CLI config (indexes empty)
.mcp.json                        Firebase MCP server (Windows: cmd /c firebase mcp)
```

## Conventions

- **Numeric standard: 2 decimal places.** Up to 7 integer digits + 2 decimals, nonnegative, max `DAILY_MAX_VALUE` (9999999.99). Round through **`round2`** (`lib/data/etp-calc.ts`) — never `toFixed`. The three gates must stay in step: `round2`, `parseDailyValue`'s `decPart.length > 2`, and `numFilter`'s `dec.slice(0, 2)` in the entry form. **This supersedes the one-decimal rule in `JalRakshak_Claude_Implementation_Prompt.md` §4** (client change, Oct 2026) — that document is a historical spec, not current behaviour. `kgToMt` deliberately keeps its whole-kilogram snap (3-dp MT) for the regulator's prescribed MT columns.
- **Units:** treatment **capacities are `KLD`**; daily water-balance **volumes are stored as `"KL"` but displayed as `m³`** — always render volumes through `displayUnit(u)` (`lib/utils.ts`; `"KL"→"m³"`, `"kWh"` unchanged) or the literal `m³`. 1 KL = 1 m³, so it's labels only. When editing volume labels, never corrupt the adjacent `KLD`.
- **Total Water Intake** = `freshWaterConsumption + etpReuse + roPermeate`. The dashboard "Today vs Yesterday" card is **date-keyed** (`dailyIntake(entries, todayStr, yesterdayStr)` on the stored local `YYYY-MM-DD`), so values roll over by calendar date; today computed client-side to avoid hydration mismatch.
- **Theming:** the dashboard uses the **`.theme-dash`** (light indigo) palette applied in `app/dashboard/layout.tsx`; marketing/auth use `:root` (light teal). Use semantic Tailwind tokens (`bg-card`, `text-muted-foreground`, `border-border`, `text-primary`).
- **Forms:** React Hook Form + Zod. Public `/register` filters input per-keystroke (alphabets-only Company/Owner/Area, digits-only Mobile) and has a live password checklist (≥8 + letter + number + special). Raw styled `<input>`s are used (the `ui/input.tsx` component is unused).
- **IDs:** `IND-###` (max existing + 1), and `Date.now()`-base36 for `R-/E-/A-/AL-` (per-submission alert ids are `AL-{id}-{idx}`).
- **Icons in data:** use `components/shared/icon.tsx` (string → Lucide) when an icon name comes from constants/data.

## Gotchas / pitfalls

- **Persistence is silent & best-effort** — `writeSlice` swallows all errors; a rules rejection or offline write fails with no UI feedback. The local store can drift from Firestore until the next successful reconcile.
- **Echo/stale suppression is client-clock based** (`updatedAt = Date.now()` + `lastWriteAt`). Robust for the single-writer-per-tenant case; concurrent admin writes rely on client clocks.
- **First admin must sign in before operators** on an empty project — the first `monitoring-admin` login bootstraps the `industries/*` docs from the local seed; until then operators bound to a seed unit see empty.
- **Old `state/app` doc is orphaned** (superseded by per-tenant; denied by rules). Don't read/write it; data there does not auto-migrate.
- **Demo credentials are published** on `/login` and in the README (`admin@rspcb.in`/`rspcb123`, `etp@demo.in`/`demo123`) — left intentionally per the user.
- **Turbopack**: no `--no-turbopack`; no 3D post-processing (see Commands).
- **Firebase MCP on Windows**: `.mcp.json` must use `command: "cmd", args: ["/c","firebase","mcp",...]` (bare `npx` → "Connection closed").
- **Build fails on unused imports/vars** (ESLint via `next build`) — clean up when removing usages.

## Deployment

- **Git remotes (two):** `origin` → `github.com/ManavBhati2004/Jalrakshak---ETP`; `inception` → `github.com/inceptionretreats-stack/Jalrakshak---ETP--RSPCB`. **Push to BOTH:** `git push origin main && git push inception main`. (Harmless recurring warning `update_ref failed for refs/remotes/...` — the push still succeeds; resync with `git update-ref refs/remotes/<remote>/main $(git rev-parse HEAD)`.)
- **Vercel (two projects, both Git-connected → auto-deploy on push):** manav (`jalrakshak-etp.vercel.app`) and inception (`jalrakshak-etp-psi.vercel.app`). The app needs no env vars (public config is in `lib/firebase.ts`) except `FIREBASE_SERVICE_ACCOUNT` for the two server routes (set on psi only; see Architecture).
- **Firebase project:** `jalrakshak-etp` (region asia-south1, Spark/free), owned by the `inceptionretreats@gmail.com` Google account. Deploy rules with `firebase deploy --only firestore:rules` or the Firebase MCP; verify live with the MCP read tools.
- Commit style: end messages with the `Co-Authored-By: Claude ...` trailer; only commit/push when asked. Currently the workflow commits directly to `main`.

## Versions & rollback

Every update is ONE commit = ONE version, tagged `vN` so it can be undone. v1–v49 were tagged on 2026-12-07 from the version log (`D:\projects\ETP-QA\VERSIONS.md`, kept outside the repo).

- **Releasing version N:**
  1. Read-only backup of the live data first: `node D:\projects\ETP-QA\scratch\backup-live.cjs vN-before` → `D:\projects\ETP-QA\backups\vN-before-<date>\` (`documents.jsonl` = every Firestore document with its exact field types, `firestore.rules`, `auth-users.json` = Firebase's login export, `manifest.json` with counts). Backups hold client data and password hashes: **never commit them**.
  2. The usual gates and push. The commit gets an annotated tag: `git tag -a vN -m "vN (<date>, <type>)\n\n<summary>"`, then push `main` AND the tag to both remotes (`git push origin main vN`, `git push inception main vN`). Rules still deploy first when they changed.
  3. Add the version to `VERSIONS.md`.
- **Undoing (only when the user asks), back to vK:**
  1. Fastest, by the user: each Vercel project → Production Deployment tile → **Instant Rollback**. On the free (Hobby) plan this goes back to the **immediately previous** deployment only. Afterwards Vercel stops auto-assigning production, so **later pushes do NOT go live** until someone clicks **Manage** on the Production Deployment tile → selects a deployment → **Confirm**. Check for this before assuming a push went live.
  2. Code: on `main`, `git revert --no-commit vK..HEAD`, check `git diff vK --stat` is empty, commit "Roll back to vK" as the NEXT version (tag it), push both remotes. History is kept, so an undone update can be brought back the same way. Locally, `rm -rf .next` before building an older version, or stale route types fail the type check.
  3. Rules: compare the live rules with vK's `firestore.rules` (`D:\projects\ETP-QA\scratch\live-rules.cjs`). Keep newer rules that only protect what vK doesn't use; deploy vK's rules only if they are part of the problem. Say which.
  4. Data, only if an update damaged it: `D:\projects\ETP-QA\scratch\restore-backup.cjs` from the backup taken before that update. It targets the local emulator by default.
     - **Preview first:** `--live --dry-run` (read-only) lists every record whose live copy changed or disappeared since the backup. Show that list to the user.
     - **The live restore** then needs `--live --confirm=<backup folder> --only=<the confirmed paths>`. Records created after the backup are never touched.
     - **Logins:** `auth-users.json` holds every login's uid, email and password hash. Restoring them keeps the same uids; keeping the passwords needs the project's password-hash settings from the Firebase console. Otherwise the Monitoring Body resets the passwords. This has not been rehearsed.
- **Rehearse a restore:** `e2e-restore-rehearsal.mjs <backup folder>` loads a backup into the emulators and checks the app shows it. It never touches the live project.

## Common tasks

- **Add a registration field to a unit:** `Industry` in `lib/types.ts` (optional); in `lib/data/registration.ts` its `REGISTRATION_FIELDS` entry, `registrationPatchFromValues`, `industryToRegistrationValues`, `STORED_FIELDS` and (if exported) `INDUSTRY_CSV_COLUMNS`; `NewUnitInput` / `buildNewUnit` in `lib/data/unit-records.ts`; the input in `components/dashboard/registration-form.tsx`; and the drafts whitelist `draftDataOk` in `firestore.rules` (a vitest checks it matches). A required field also changes what counts as complete.
- **Add/modify a store action:** edit `lib/store/data.ts`. It mutates the flat arrays; the persist adapter shards automatically — no Firestore code needed in the action.
- **Change access rules:** edit `firestore.rules`, deploy, and mirror the client scoping in `firestoreStorage.setItem` / `StoreHydrator` / `canAccessPath` if relevant.
- **Verify live data:** use the Firebase MCP tools (`firestore_get_document` on `industries/{id}` and `users/{uid}`, `auth_get_users`). Prefer testing against a throwaway `state/qatest`-style doc for writes; never clobber real tenant docs.
- **After any change:** `pnpm build` must pass, then commit + push **both** remotes.

## Known dead code (safe to ignore / candidates for removal)
- `components/charts/index.tsx` — the entire Recharts wrapper module is unused.
- `components/ui/*` unused primitives: `input, card, badge, select, tabs, avatar, progress, scroll-area, textarea, skeleton, separator, label`.
- `SortHeader` (data-table.tsx), `StaggerReveal`/`staggerItem` (section-reveal.tsx).
- `reports-panel.tsx` hardcodes `TODAY = "2026-06-20"` (data-freshness quirk vs the live date in `etp-overview.tsx`).

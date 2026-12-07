/* ============================================================
   JalRakshak — compliance document storage (CTE / CTO / Authorization / Notice)

   This app is client-only Firebase on the Spark plan: there is no server and no
   Cloud Storage bucket. PDFs are therefore stored in Firestore, split across
   native `Bytes` chunks (NOT base64 — that would inflate every file by a third).

   They live in a SUBCOLLECTION, never inside the tenant's `json` blob, because
   that blob is re-serialized and rewritten on every single store mutation and is
   live-streamed in full to the regulator. A subcollection is invisible to both
   paths: Firestore collection reads never include subcollections.

       industries/{industryId}/docs/{docType}                        <- metadata
       industries/{industryId}/docs/{docType}/chunks/{uploadId}-{n}  <- bytes

   Isolation is enforced by firestore.rules (owner read/write, admin read), not
   by this module. Verified empirically: a cross-tenant read returns
   permission-denied.
   ============================================================ */

import { Bytes, collection, deleteDoc, doc, getDoc, getDocs, onSnapshot, serverTimestamp, setDoc, Timestamp, writeBatch, type Unsubscribe } from "firebase/firestore";
import { auth, db } from "@/lib/firebase";
import { REVIEWED_DOCUMENT_TYPES, type DocumentReviewStatus, type EtpDocumentMeta, type EtpDocumentReview, type EtpDocumentType } from "@/lib/types";
import { CHUNK_BYTES, checkPdfName, formatBytes, hasPdfMagic, joinChunks, planBatches, splitChunks, MAX_DOCUMENT_BYTES } from "@/lib/data/document-chunks";

export { formatBytes, splitChunks, joinChunks, MAX_DOCUMENT_BYTES };


export type UploadResult = { ok: true; meta: EtpDocumentMeta } | { ok: false; error: string };

/** Plenty for a status note; bounded so the metadata document stays small. */
export const MAX_REMARK_CHARS = 500;

const metaRef = (industryId: string, docType: EtpDocumentType) => doc(db, "industries", industryId, "docs", docType);
const chunksCol = (industryId: string, docType: EtpDocumentType) => collection(db, "industries", industryId, "docs", docType, "chunks");
const reviewsCol = (industryId: string) => collection(db, "industries", industryId, "docReviews");

/**
 * Validate before touching the network. Checks extension, MIME and the actual `%PDF`
 * magic bytes — a renamed .docx is rejected rather than stored as a broken "PDF".
 * Client-side only, and therefore advisory: there is no server to re-check it.
 */
export async function validatePdf(file: File): Promise<{ ok: true } | { ok: false; error: string }> {
  const named = checkPdfName(file.name, file.size);
  if (!named.ok) return named;
  if (file.type && file.type !== "application/pdf") return { ok: false, error: `Expected a PDF, got "${file.type}".` };
  try {
    // Reject a renamed .docx rather than storing it as a broken "PDF".
    if (!hasPdfMagic(new Uint8Array(await file.slice(0, 5).arrayBuffer()))) {
      return { ok: false, error: "That file is not a valid PDF (missing PDF header)." };
    }
  } catch {
    return { ok: false, error: "Could not read the file." };
  }
  return { ok: true };
}

/**
 * Upload (or replace) one document.
 *
 * Replacement is deliberately ordered so a reader never sees a torn file: the NEW
 * chunks are written first under a fresh uploadId, the metadata is flipped to point
 * at them, and only then are the old chunks deleted. A failed upload leaves the
 * previous document intact and simply orphans some chunks.
 */
export async function uploadDocument(input: {
  industryId: string;
  docType: EtpDocumentType;
  file: File;
  uploadedByUid: string;
  onProgress?: (fraction: number) => void;
}): Promise<UploadResult> {
  const { industryId, docType, file, uploadedByUid, onProgress } = input;

  const valid = await validatePdf(file);
  if (!valid.ok) return valid;

  try {
    const previous = await getDoc(metaRef(industryId, docType));
    const prev = previous.exists() ? (previous.data() as EtpDocumentMeta) : null;

    const bytes = new Uint8Array(await file.arrayBuffer());
    const parts = splitChunks(bytes, CHUNK_BYTES);
    // Unique per upload; also what makes replacement atomic.
    const uploadId = `u${Date.now().toString(36)}${Math.floor(Math.random() * 1e6).toString(36)}`;

    // 1. write the new chunks, batched under both the op and payload limits
    let written = 0;
    for (const group of planBatches(parts.map((p) => p.length))) {
      const batch = writeBatch(db);
      for (const i of group) {
        batch.set(doc(chunksCol(industryId, docType), `${uploadId}-${i}`), { i, data: Bytes.fromUint8Array(parts[i]) });
      }
      await batch.commit();
      written += group.length;
      onProgress?.(Math.min(0.95, written / (parts.length + 1)));
    }

    // 2. flip the metadata to the new upload — this is the commit point
    const meta: EtpDocumentMeta = {
      docType,
      filename: file.name,
      size: file.size,
      contentType: "application/pdf",
      uploadId,
      chunkCount: parts.length,
      uploadedAt: new Date().toISOString(),
      uploadedByUid,
      complete: true,
      // Carried explicitly: the setDoc below is a full-document write, so anything not
      // named here would be erased on every replace.
      ...(prev?.remark ? { remark: prev.remark, remarkAt: prev.remarkAt, remarkByUid: prev.remarkByUid } : {}),
    };
    await setDoc(metaRef(industryId, docType), meta);
    onProgress?.(1);

    // 3. only now retire the previous chunks; failure here is harmless litter
    if (prev?.uploadId && prev.uploadId !== uploadId) {
      await Promise.all(
        Array.from({ length: prev.chunkCount ?? 0 }, (_, i) =>
          deleteDoc(doc(chunksCol(industryId, docType), `${prev.uploadId}-${i}`)).catch(() => {}),
        ),
      );
    }
    return { ok: true, meta };
  } catch (e) {
    const code = (e as { code?: string }).code ?? "";
    if (code === "permission-denied") return { ok: false, error: "You do not have permission to upload for this unit." };
    return { ok: false, error: "Upload failed. Check your connection and try again." };
  }
}

/**
 * Save (or clear) the operator's remark for one slot.
 *
 * `merge: true` is load-bearing twice over: it creates the metadata document for a slot that has
 * no PDF yet, and it leaves every file field untouched on a slot that does.
 */
export async function saveDocumentRemark(
  industryId: string,
  docType: EtpDocumentType,
  remark: string,
  uid: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const text = remark.trim().slice(0, MAX_REMARK_CHARS);
    await setDoc(
      metaRef(industryId, docType),
      { docType, remark: text, remarkAt: new Date().toISOString(), remarkByUid: uid },
      { merge: true },
    );
    return { ok: true };
  } catch (e) {
    const code = (e as { code?: string }).code ?? "";
    if (code === "permission-denied") return { ok: false, error: "You do not have permission to edit this unit's documents." };
    return { ok: false, error: "Could not save the remark. Check your connection and try again." };
  }
}

/** All four slots' metadata for a unit, keyed by docType. Missing = not uploaded. */
export async function listDocuments(industryId: string): Promise<Partial<Record<EtpDocumentType, EtpDocumentMeta>>> {
  const out: Partial<Record<EtpDocumentType, EtpDocumentMeta>> = {};
  try {
    const snap = await getDocs(collection(db, "industries", industryId, "docs"));
    snap.forEach((d) => {
      const m = d.data() as EtpDocumentMeta;
      // A slot holding only a remark has no `complete` flag but is still real.
      if (m?.complete || m?.remark) out[d.id as EtpDocumentType] = m;
    });
  } catch {
    // best-effort: an unreadable unit simply shows nothing uploaded
  }
  return out;
}

/** The slots holding a complete PDF upload (a slot with only a remark has no PDF on file). */
export function documentsOnFile(docs: Partial<Record<EtpDocumentType, EtpDocumentMeta>>): EtpDocumentType[] {
  return (Object.keys(docs) as EtpDocumentType[]).filter((k) => docs[k]?.complete === true);
}

/** A unit's slots holding a complete PDF upload, or null when they could not be read. Metadata only, never the PDFs. */
export async function listDocumentsOnFile(industryId: string): Promise<EtpDocumentType[] | null> {
  try {
    const snap = await getDocs(collection(db, "industries", industryId, "docs"));
    return snap.docs.filter((d) => (d.data() as EtpDocumentMeta)?.complete === true).map((d) => d.id as EtpDocumentType);
  } catch {
    return null;
  }
}

/** Live view of a unit's documents. `onError` fires if they cannot be read at all. */
export function subscribeDocuments(
  industryId: string,
  onData: (docs: Partial<Record<EtpDocumentType, EtpDocumentMeta>>) => void,
  onError: () => void,
): Unsubscribe {
  return onSnapshot(
    collection(db, "industries", industryId, "docs"),
    (snap) => {
      const out: Partial<Record<EtpDocumentType, EtpDocumentMeta>> = {};
      snap.forEach((d) => {
        const m = d.data() as EtpDocumentMeta;
        if (m?.complete || m?.remark) out[d.id as EtpDocumentType] = m;
      });
      onData(out);
    },
    onError,
  );
}

/** Live view of the Monitoring Body's status and remark on a unit's documents. */
export function subscribeDocumentReviews(industryId: string, onData: (reviews: Partial<Record<EtpDocumentType, EtpDocumentReview>>) => void): Unsubscribe {
  return onSnapshot(
    reviewsCol(industryId),
    (snap) => {
      const out: Partial<Record<EtpDocumentType, EtpDocumentReview>> = {};
      snap.forEach((d) => {
        const r = d.data({ serverTimestamps: "estimate" });
        out[d.id as EtpDocumentType] = { status: r.status, remark: r.remark, byUid: r.byUid, at: r.at instanceof Timestamp ? r.at.toDate().toISOString() : "" };
      });
      onData(out);
    },
    () => onData({}),
  );
}

/** Set the Monitoring Body's latest status and remark on one document. */
export async function saveDocumentReview(
  industryId: string,
  docType: EtpDocumentType,
  status: DocumentReviewStatus,
  remark: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const user = auth.currentUser;
  if (!user) return { ok: false, error: "Your session has expired. Sign in again." };
  try {
    await setDoc(doc(reviewsCol(industryId), docType), { status, remark: remark.trim().slice(0, MAX_REMARK_CHARS), at: serverTimestamp(), byUid: user.uid });
    return { ok: true };
  } catch {
    return { ok: false, error: "Could not save. Check your connection and try again." };
  }
}

/** Remove a unit's reviews, along with the unit itself. */
export async function deleteDocumentReviews(industryId: string): Promise<boolean> {
  try {
    await Promise.all(REVIEWED_DOCUMENT_TYPES.map((t) => deleteDoc(doc(reviewsCol(industryId), t))));
    return true;
  } catch {
    return false;
  }
}

/** Fetch and reassemble a stored PDF. Returns null when absent or unreadable. */
export async function fetchDocumentBlob(industryId: string, docType: EtpDocumentType): Promise<{ blob: Blob; meta: EtpDocumentMeta } | null> {
  try {
    const metaSnap = await getDoc(metaRef(industryId, docType));
    if (!metaSnap.exists()) return null;
    const meta = metaSnap.data() as EtpDocumentMeta;
    if (!meta.complete || !meta.uploadId) return null;

    const parts = await Promise.all(
      Array.from({ length: meta.chunkCount }, async (_, i) => {
        const c = await getDoc(doc(chunksCol(industryId, docType), `${meta.uploadId}-${i}`));
        const raw = c.exists() ? (c.data().data as Bytes | undefined) : undefined;
        return raw ? raw.toUint8Array() : null;
      }),
    );
    // A missing chunk means the stored file is incomplete — never serve a corrupt PDF.
    if (parts.some((p) => p == null)) return null;
    const bytes = joinChunks(parts as Uint8Array[]);
    return { blob: new Blob([bytes as unknown as BlobPart], { type: meta.contentType || "application/pdf" }), meta };
  } catch {
    return null;
  }
}

/** Remove a document and all of its chunks. */
export async function deleteDocument(industryId: string, docType: EtpDocumentType): Promise<boolean> {
  try {
    const snap = await getDoc(metaRef(industryId, docType));
    const meta = snap.exists() ? (snap.data() as EtpDocumentMeta) : null;
    await deleteDoc(metaRef(industryId, docType));
    if (meta?.uploadId) {
      await Promise.all(
        Array.from({ length: meta.chunkCount ?? 0 }, (_, i) =>
          deleteDoc(doc(chunksCol(industryId, docType), `${meta.uploadId}-${i}`)).catch(() => {}),
        ),
      );
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Show in `tab` (view) or save to disk (download). Mirrors the download helper in
 * `excel-export.ts` — body-append before click and a delayed revoke, which the older
 * CSV helpers get wrong.
 *
 * `tab` is opened by the caller on the click itself: a popup blocker allows that, but not a tab
 * opened once the file has loaded. Without one (blocked) a view falls back to a download, so the
 * click is never silently lost.
 */
export function presentBlob(blob: Blob, filename: string, tab: Window | null) {
  const url = URL.createObjectURL(blob);
  if (tab) {
    tab.opener = null;
    tab.location.href = url;
  } else {
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

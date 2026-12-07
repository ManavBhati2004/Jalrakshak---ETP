"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { documentsOnFile, listDocumentsOnFile, subscribeDocuments } from "@/lib/data/documents";
import { subscribeOwnRegistrationReview } from "@/lib/data/registration-ops";
import type { EtpDocumentType, RegistrationReview } from "@/lib/types";

/**
 * The signed-in factory's own registration decision and its documents on file, both live. Until
 * both are `loaded`, a status must not be shown: the factory would briefly look incomplete.
 */
export function useOwnRegistration(industryId: string | null) {
  const [review, setReview] = useState<{ review: RegistrationReview | null; loaded: boolean; error: boolean }>({ review: null, loaded: false, error: false });
  const [docs, setDocs] = useState<{ onFile: EtpDocumentType[]; loaded: boolean; error: boolean }>({ onFile: [], loaded: false, error: false });
  useEffect(() => {
    if (!industryId) return;
    return subscribeOwnRegistrationReview(
      industryId,
      (r) => setReview({ review: r, loaded: true, error: false }),
      () => setReview((s) => ({ ...s, loaded: true, error: true })),
    );
  }, [industryId]);
  useEffect(() => {
    if (!industryId) return;
    return subscribeDocuments(
      industryId,
      (d) => setDocs({ onFile: documentsOnFile(d), loaded: true, error: false }),
      () => setDocs((s) => ({ ...s, loaded: true, error: true })),
    );
  }, [industryId]);
  return { review, docs };
}

/**
 * The Monitoring Body's list: every unit's documents on file, read once per unit (metadata only).
 * A unit missing from `byUnit` is still loading; `null` means it could not be read. `update` takes a
 * fresher answer for one unit - its open window reads that unit's documents live.
 */
export function useDocumentsOnFile(ids: readonly string[]) {
  const key = [...ids].sort().join(",");
  const [byUnit, setByUnit] = useState<Record<string, EtpDocumentType[] | null>>({});
  const requested = useRef(new Set<string>());
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    const todo = (key ? key.split(",") : []).filter((id) => !requested.current.has(id));
    if (!todo.length) return;
    todo.forEach((id) => requested.current.add(id));
    void Promise.all(todo.map(async (id) => [id, await listDocumentsOnFile(id)] as const)).then((rows) => {
      if (mounted.current) setByUnit((s) => ({ ...s, ...Object.fromEntries(rows) }));
    });
  }, [key]);
  const update = useCallback((id: string, onFile: EtpDocumentType[]) => setByUnit((s) => ({ ...s, [id]: onFile })), []);
  return { byUnit, update };
}

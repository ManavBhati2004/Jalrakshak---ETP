"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowRight, BadgeCheck, CheckCircle2, Clock, FileWarning, Loader2, Send, TriangleAlert } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { StatusBadge } from "@/components/shared/status-badge";
import {
  REGISTRATION_PROGRESS_LABELS,
  REGISTRATION_SECTION_LABELS,
  registrationCompleteness,
  registrationProgress,
  registrationStatusOf,
  type MissingItem,
  type RegistrationProgress,
  type RegistrationSection,
} from "@/lib/data/registration";
import { resubmitOwnRegistration } from "@/lib/data/registration-ops";
import type { EtpDocumentType, Industry, RegistrationReview } from "@/lib/types";
import { cn, formatDate } from "@/lib/utils";

type ReviewState = { review: RegistrationReview | null; loaded: boolean; error: boolean };
type DocsState = { onFile: EtpDocumentType[]; loaded: boolean; error: boolean };

/** Where on My Registration each missing item is filled in. */
export function ownRegistrationHref(m: MissingItem): string {
  if (m.group === "documents") return "#reg-documents";
  if (m.group === "authorisations") return "#reg-hwm";
  return `#reg-${m.section ?? "unit"}`;
}

/**
 * What a registration still lacks: the details grouped by form section (one chip per section, its
 * fields in the tooltip), each authorization, each document. `hrefOf` links an item to where it is
 * filled in - the factory's own page; the Monitoring Body's window shows them without links.
 */
export function RegistrationChecklist({ missing, hrefOf }: { missing: MissingItem[]; hrefOf?: (m: MissingItem) => string }) {
  const details = missing.filter((m) => m.group === "details");
  const sections = [...new Set(details.map((m) => m.section ?? "unit"))] as RegistrationSection[];
  const rows: { title: string; chips: { key: string; text: string; title: string; href?: string }[] }[] = [
    {
      title: "Details",
      chips: sections.map((s) => {
        const inSection = details.filter((m) => (m.section ?? "unit") === s);
        const first = inSection[0];
        return {
          key: s,
          text: `${REGISTRATION_SECTION_LABELS[s]} · ${inSection.length}`,
          title: inSection.map((m) => m.message).join("\n"),
          href: first ? hrefOf?.(first) : undefined,
        };
      }),
    },
    {
      title: "Authorizations",
      chips: missing.filter((m) => m.group === "authorisations").map((m) => ({ key: m.key, text: `${m.label}: Pending`, title: m.message, href: hrefOf?.(m) })),
    },
    {
      title: "Documents",
      chips: missing.filter((m) => m.group === "documents").map((m) => ({ key: m.key, text: m.label, title: m.message, href: hrefOf?.(m) })),
    },
  ];
  return (
    <div className="space-y-2" data-testid="registration-checklist">
      {rows.map((row) => (
        <div key={row.title} className="flex flex-col gap-1.5 sm:flex-row sm:items-start sm:gap-3">
          <p className="pt-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground sm:w-32 sm:shrink-0">{row.title}</p>
          {row.chips.length ? (
            <ul className="flex flex-wrap gap-1.5">
              {row.chips.map((c) => {
                const body = (
                  <>
                    <FileWarning className="h-3.5 w-3.5 shrink-0" />
                    {c.text}
                  </>
                );
                const cls = "inline-flex items-center gap-1 rounded-full bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-700 ring-1 ring-inset ring-amber-500/25";
                return (
                  <li key={c.key} title={c.title}>
                    {c.href ? (
                      <a href={c.href} className={cn(cls, "hover:bg-amber-500/20")}>
                        {body}
                      </a>
                    ) : (
                      <span className={cls}>{body}</span>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="flex items-center gap-1.5 pt-0.5 text-xs font-medium text-emerald-600">
              <CheckCircle2 className="h-3.5 w-3.5" /> Complete
            </p>
          )}
        </div>
      ))}
    </div>
  );
}

/** The factory's registration as it stands, or null while its decision or documents are still loading. */
function progressOf(unit: Industry, review: ReviewState, docs: DocsState) {
  if (!review.loaded || !docs.loaded || review.error || docs.error) return null;
  const status = registrationStatusOf(unit, review.review);
  const completeness = registrationCompleteness(unit, docs.onFile);
  return { status, completeness, progress: registrationProgress(status, completeness.complete) };
}

const PROGRESS_TEXT: Record<RegistrationProgress, string> = {
  INCOMPLETE: "Your registration still needs the items below. Your daily logbook does not wait for them: fill them in and save whenever you are ready.",
  SUBMITTED: "Everything is in. Your registration is with the Monitoring Body for approval.",
  APPROVED: "The Monitoring Body has approved your registration.",
  REJECTED: "The Monitoring Body rejected your registration. Correct what it asks for below, then send it back for review.",
};

/** The factory's own registration status, with what is missing and (when rejected) the way back. My Registration. */
export function OwnRegistrationCard({ unit, review, docs }: { unit: Industry; review: ReviewState; docs: DocsState }) {
  const [busy, setBusy] = useState(false);
  const state = progressOf(unit, review, docs);
  if (review.error || docs.error) {
    return <p className="rounded-2xl border border-red-300 bg-red-50 p-4 text-sm text-red-800">Your registration status could not be loaded. Check your connection and reload the page.</p>;
  }
  if (!state) {
    return (
      <p className="flex items-center gap-2 rounded-2xl border border-border bg-card p-4 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading your registration status…
      </p>
    );
  }
  const { progress, completeness } = state;
  const r = review.review;
  const resubmit = async () => {
    setBusy(true);
    const res = await resubmitOwnRegistration(unit.id);
    setBusy(false);
    if (!res.ok) {
      toast.error("Registration not sent back", { description: res.error });
      return;
    }
    toast.success("Registration sent back for review", { description: "The Monitoring Body will review it again." });
  };
  return (
    <section data-testid="own-registration-card" className="space-y-3 rounded-2xl border border-border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-2 font-display text-lg font-bold text-foreground">
          <BadgeCheck className="h-5 w-5 text-primary" /> Registration status
        </p>
        <StatusBadge status={progress.toLowerCase()} label={REGISTRATION_PROGRESS_LABELS[progress]} />
      </div>
      <p className="text-sm text-muted-foreground">{PROGRESS_TEXT[progress]}</p>
      {progress === "REJECTED" && r?.remark ? (
        <p className="whitespace-pre-wrap rounded-xl border border-red-300 bg-red-50 p-3 text-sm text-red-800">“{r.remark}”</p>
      ) : null}
      {r && progress !== "INCOMPLETE" ? (
        <p className="text-xs text-muted-foreground">
          {REGISTRATION_PROGRESS_LABELS[r.status]} {formatDate(r.at || null, true)}
        </p>
      ) : null}
      {!completeness.complete ? (
        <div className="rounded-xl border border-border bg-muted/30 p-3">
          <p className="mb-2 text-xs text-muted-foreground">
            {completeness.missing.length} item{completeness.missing.length === 1 ? "" : "s"} missing. Select one to go to it.
          </p>
          <RegistrationChecklist missing={completeness.missing} hrefOf={ownRegistrationHref} />
        </div>
      ) : null}
      <p className="text-xs text-muted-foreground">
        Login (Gmail ID): <span className="font-semibold text-foreground">{unit.email || "—"}</span> · Unit {unit.id}
      </p>
      {progress === "REJECTED" ? (
        <Button type="button" disabled={busy} onClick={() => void resubmit()} className="h-10 gap-2 rounded-xl">
          <Send className="h-4 w-4" /> {busy ? "Sending…" : "Send back for review"}
        </Button>
      ) : null}
    </section>
  );
}

/** One line on the factory's dashboard while its registration needs something; nothing once approved and complete. */
export function OwnRegistrationBanner({ unit, review, docs }: { unit: Industry; review: ReviewState; docs: DocsState }) {
  const state = progressOf(unit, review, docs);
  if (!state) return null;
  const { progress, completeness } = state;
  if (progress === "APPROVED" && completeness.complete) return null;
  const n = completeness.missing.length;
  const tone =
    progress === "REJECTED"
      ? { box: "border-red-300 bg-red-50 text-red-900", icon: TriangleAlert, text: `Registration rejected${review.review?.remark ? `: ${review.review.remark}` : ""}`, cta: "Correct and send back" }
      : progress === "SUBMITTED"
        ? { box: "border-sky-300 bg-sky-50 text-sky-900", icon: Clock, text: "Registration submitted, awaiting the Monitoring Body's approval", cta: "View" }
        : { box: "border-amber-300 bg-amber-50 text-amber-900", icon: TriangleAlert, text: `Registration incomplete: ${n} item${n === 1 ? "" : "s"} missing`, cta: "Complete now" };
  const Icon = tone.icon;
  return (
    <div data-testid="own-registration-banner" className={cn("flex flex-col gap-2 rounded-2xl border p-3 text-sm sm:flex-row sm:items-center sm:justify-between sm:px-4", tone.box)}>
      <p className="flex min-w-0 items-start gap-2">
        <Icon className="mt-0.5 h-4 w-4 shrink-0" />
        <span className="min-w-0 break-words">{tone.text}</span>
      </p>
      <Link href="/dashboard/registration" className="inline-flex shrink-0 items-center gap-1 font-semibold underline-offset-2 hover:underline">
        {tone.cta} <ArrowRight className="h-4 w-4" />
      </Link>
    </div>
  );
}

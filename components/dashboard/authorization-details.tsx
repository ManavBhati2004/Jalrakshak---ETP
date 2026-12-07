import Link from "next/link";
import { FlaskConical, Pencil, Recycle } from "lucide-react";
import { formatAuthorisation, formatQuantity, legacySludgePerDay, saltAuthorisation, sludgeAuthorisation, type Authorisation } from "@/lib/data/etp-calc";
import { AUTHORISATION_PERIOD_LABELS, type Industry } from "@/lib/types";
import { cn } from "@/lib/utils";

/**
 * A unit's Sludge and MEE Salt authorizations as two cards: the authorized quantity, its unit and
 * period, and the combined line ("1.5 MT / Per Annum"). Pending when not submitted. Read from the
 * store, so a saved change shows at once. The factory's dashboard and the Monitoring Body's unit
 * window both use it.
 */
export function AuthorizationDetails({ industry, editHref, className }: { industry: Industry; editHref?: string; className?: string }) {
  const cards = [
    { kind: "sludge", title: "Sludge Authorization", icon: Recycle, accent: "#a78bfa", authorisation: sludgeAuthorisation(industry), note: legacySludgePerDay(industry) },
    { kind: "salt", title: "MEE Salt Authorization", icon: FlaskConical, accent: "#f472b6", authorisation: saltAuthorisation(industry), note: null },
  ];
  return (
    // A container: the cards sit side by side only where THIS section is wide enough (the dashboard),
    // and stack in a narrow place (the Monitoring Body's unit window, a phone).
    <section aria-labelledby={`auth-details-${industry.id}`} className={cn("@container rounded-2xl border border-border bg-card p-4 sm:p-5", className)}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={`auth-details-${industry.id}`} className="font-display text-lg font-bold text-foreground">
          Authorization Details
        </h3>
        {editHref ? (
          <Link href={editHref} className="inline-flex items-center gap-1.5 text-sm font-semibold text-primary hover:underline">
            <Pencil className="h-3.5 w-3.5" /> Edit in My Registration
          </Link>
        ) : null}
      </div>
      <div className="mt-3 grid gap-3 @xl:grid-cols-2">
        {cards.map(({ kind, ...c }) => (
          <AuthorizationCard key={kind} testId={`auth-card-${kind}`} {...c} />
        ))}
      </div>
    </section>
  );
}

function AuthorizationCard({
  testId,
  title,
  icon: Icon,
  accent,
  authorisation: a,
  note,
}: {
  testId: string;
  title: string;
  icon: typeof Recycle;
  accent: string;
  authorisation: Authorisation | null;
  note: string | null;
}) {
  return (
    <div data-testid={testId} className="min-w-0 rounded-xl border border-border bg-muted/30 p-4">
      <div className="flex items-start justify-between gap-2">
        <p className="flex min-w-0 items-center gap-2 text-sm font-semibold text-foreground">
          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg" style={{ background: `${accent}22`, color: accent }}>
            <Icon className="h-4 w-4" />
          </span>
          {title}
        </p>
        <span
          className={cn(
            "shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold",
            a ? "bg-emerald-500/10 text-emerald-600" : "bg-amber-500/10 text-amber-600",
          )}
        >
          {a ? "Submitted" : "Pending"}
        </span>
      </div>
      {a ? (
        <>
          <p className="mt-3 break-words font-display text-xl font-bold text-foreground sm:text-2xl">{formatAuthorisation(a)}</p>
          <dl className="mt-3 grid grid-cols-3 gap-2 text-xs">
            <div className="min-w-0">
              <dt className="text-muted-foreground">Authorized Quantity</dt>
              <dd className="mt-0.5 truncate font-semibold text-foreground">{formatQuantity(a.quantity)}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-muted-foreground">Unit</dt>
              <dd className="mt-0.5 font-semibold text-foreground">{a.unit}</dd>
            </div>
            <div className="min-w-0">
              <dt className="text-muted-foreground">Period</dt>
              <dd className="mt-0.5 font-semibold text-foreground">{AUTHORISATION_PERIOD_LABELS[a.period]}</dd>
            </div>
          </dl>
        </>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">Not submitted yet: the authorized quantity, unit and period are still to be entered.</p>
      )}
      {note ? <p className="mt-2 text-xs text-muted-foreground">Also on record from before: {note}.</p> : null}
    </div>
  );
}

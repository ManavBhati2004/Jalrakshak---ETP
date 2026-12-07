"use client";

import { useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { PageHeader } from "@/components/dashboard/page-header";
import { RegistrationForm } from "@/components/dashboard/registration-form";
import { OwnRegistrationCard } from "@/components/dashboard/registration-status";
import { DocumentsPanel } from "@/components/dashboard/documents-panel";
import { industryToRegistrationValues } from "@/lib/data/registration";
import { useOwnRegistration } from "@/lib/hooks/use-registration-progress";
import { useAuthStore } from "@/lib/store/auth";
import { useDataStore } from "@/lib/store/data";
import type { Industry } from "@/lib/types";

/**
 * A factory completes or updates its own registration: its details and both authorizations (the
 * registration form, saved field by field), and its documents. Nothing here ever holds up the daily
 * logbook. An approved registration stays approved when it is changed.
 */
export default function MyRegistrationPage() {
  const industryId = useAuthStore((s) => s.industryId);
  const uid = useAuthStore((s) => s.uid);
  const industries = useDataStore((s) => s.industries);
  const unit = industries.find((i) => i.id === industryId);
  const { review, docs } = useOwnRegistration(unit ? unit.id : null);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="ETP Industry · Registration"
        title="My Registration"
        description="Complete or update your registration details, authorizations and documents. Your daily logbook never waits for these."
      />
      {unit ? (
        <div className="mx-auto max-w-3xl space-y-6">
          <OwnRegistrationCard unit={unit} review={review} docs={docs} />
          <SelfForm unit={unit} />
          <div id="reg-documents" className="scroll-mt-24">
            <DocumentsPanel industryId={unit.id} industryName={unit.name} canUpload uid={uid} />
          </div>
        </div>
      ) : industryId ? (
        <p className="flex items-center justify-center gap-2 rounded-2xl border border-border bg-card p-6 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading your unit…
        </p>
      ) : (
        <div className="rounded-2xl border border-border bg-card p-6 text-center text-sm text-muted-foreground">
          <p className="font-semibold text-foreground">No ETP unit is linked to this login.</p>
          <Link href="/login" className="mt-2 inline-block font-semibold text-primary hover:underline">
            Sign in again
          </Link>
        </div>
      )}
    </div>
  );
}

/**
 * Mounted once the unit is loaded. The values it opens with are taken once: a later change to the
 * unit must not reset what the factory is typing (the form shows it as "changed elsewhere").
 */
function SelfForm({ unit }: { unit: Industry }) {
  const [initial] = useState(() => industryToRegistrationValues(unit));
  return <RegistrationForm mode={{ kind: "self", industryId: unit.id }} initial={initial} />;
}

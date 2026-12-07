/* ============================================================
   A new ETP unit's records - the pure builders.

   Both ways a unit comes into being build it here, so the two can never differ:
   - the Monitoring Body's registration form (in the officer's browser, `createUnitIfFree`), which
     fills every detail;
   - a factory registering itself (on the server, app/api/register), which gives only its name and
     email and completes the rest later.
   No Firebase here: the server route imports this file too.
   ============================================================ */

import { complianceStatus } from "@/lib/constants";
import type { IndustrySlice } from "@/lib/data/firestore-storage";
import type { ComplianceRecord, Industry } from "@/lib/types";

/** Every new unit starts at this compliance score, as it always has. */
export const NEW_UNIT_COMPLIANCE_SCORE = 75;

/** What a registration provides. Only the name and the email are always there. */
export type NewUnitInput = Partial<
  Pick<
    Industry,
    | "ownerName" | "area" | "address" | "mobile" | "consentNumber" | "permittedKLD" | "etpCapacity" | "roCapacity" | "meeCapacity"
    | "cetpId" | "maxEffluentGeneration" | "roStage1" | "roStage2" | "roStage3" | "roStage4"
    | "misId" | "tehsil" | "district" | "consentOrderNo" | "consentOrderDate" | "consentValidFrom" | "consentValidTo"
    | "hwmAuthNo" | "hwmAuthDate" | "hwmValidFrom" | "hwmValidTo"
    | "authorisedQuantityKg" | "authorisedSourceQuantity" | "authorisedSourceUnit" | "authorisedPeriod"
    | "saltAuthorisedQuantity" | "saltAuthorisedUnit" | "saltAuthorisedKg" | "saltAuthorisedPeriod"
    | "hwmRemarks" | "tsdfName" | "tsdfAddress" | "signatoryName" | "signatoryDesignation"
  >
> & {
  name: string;
  email: string;
  /** Stamps `registrationCompletedAt`: the Monitoring Body's form submits complete registrations. */
  registrationComplete?: boolean;
};

/**
 * A new unit, pending approval. Text a registration did not give is "" and capacities are 0, never
 * missing: pages read them directly. Optional fields it did not give stay absent.
 */
export function buildNewUnit(id: string, input: NewUnitInput, nowIso: string): Industry {
  const cetpId = input.cetpId ?? null;
  return {
    id,
    name: input.name,
    ownerName: input.ownerName ?? "",
    area: input.area ?? "",
    address: input.address,
    contactPerson: input.ownerName ?? "",
    mobile: input.mobile ?? "",
    email: input.email,
    consentNumber: input.consentNumber ?? "",
    permittedKLD: input.permittedKLD ?? 0,
    status: "pending",
    cetpId,
    isIndividualETP: cetpId === null,
    complianceScore: NEW_UNIT_COMPLIANCE_SCORE,
    etpCapacity: input.etpCapacity ?? 0,
    roCapacity: input.roCapacity ?? 0,
    meeCapacity: input.meeCapacity ?? 0,
    maxEffluentGeneration: input.maxEffluentGeneration,
    roStage1: input.roStage1,
    roStage2: input.roStage2,
    roStage3: input.roStage3,
    roStage4: input.roStage4,
    misId: input.misId || undefined,
    tehsil: input.tehsil,
    district: input.district,
    consentOrderNo: input.consentOrderNo,
    consentOrderDate: input.consentOrderDate,
    consentValidFrom: input.consentValidFrom,
    consentValidTo: input.consentValidTo,
    hwmAuthNo: input.hwmAuthNo,
    hwmAuthDate: input.hwmAuthDate,
    hwmValidFrom: input.hwmValidFrom,
    hwmValidTo: input.hwmValidTo,
    authorisedQuantityKg: input.authorisedQuantityKg,
    authorisedSourceQuantity: input.authorisedSourceQuantity,
    authorisedSourceUnit: input.authorisedSourceUnit,
    authorisedPeriod: input.authorisedPeriod,
    saltAuthorisedQuantity: input.saltAuthorisedQuantity,
    saltAuthorisedUnit: input.saltAuthorisedUnit,
    saltAuthorisedKg: input.saltAuthorisedKg,
    saltAuthorisedPeriod: input.saltAuthorisedPeriod,
    hwmRemarks: input.hwmRemarks,
    tsdfName: input.tsdfName,
    tsdfAddress: input.tsdfAddress,
    signatoryName: input.signatoryName,
    signatoryDesignation: input.signatoryDesignation,
    registrationCompletedAt: input.registrationComplete ? nowIso : null,
    lastReadingAt: null,
    alertsCount: 0,
    registeredAt: nowIso,
  };
}

/** A new unit's compliance record. */
export function buildComplianceRecord(unit: Pick<Industry, "id" | "name" | "cetpId">, score = NEW_UNIT_COMPLIANCE_SCORE): ComplianceRecord {
  return {
    industryId: unit.id,
    industryName: unit.name,
    cetpId: unit.cetpId,
    score,
    status: complianceStatus(score),
    submissionRate: 0,
    alertCount: 0,
    trend: ["Jan", "Feb", "Mar", "Apr", "May", "Jun"].map((m) => ({ label: m, value: score })),
  };
}

/** A new unit's whole slice, as stored in `industries/{id}.json`. */
export function buildNewUnitSlice(unit: Industry): IndustrySlice {
  return { industry: unit, readings: [], etpEntries: [], approvals: [], alerts: [], compliance: buildComplianceRecord(unit) };
}

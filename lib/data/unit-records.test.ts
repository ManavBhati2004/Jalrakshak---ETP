import { describe, it, expect } from "vitest";
import { buildComplianceRecord, buildNewUnit, buildNewUnitSlice, NEW_UNIT_COMPLIANCE_SCORE } from "@/lib/data/unit-records";
import { mergeSlices } from "@/lib/data/firestore-storage";

const NOW = "2026-12-08T10:00:00.000Z";

describe("a new unit's records", () => {
  it("a factory that signs up gets every field the pages read: text empty, capacities 0, never missing", () => {
    const u = buildNewUnit("IND-069", { name: "Shree Ganesh Textiles", email: "shree@gmail.com" }, NOW);
    // exactly what is stored (a JSON round trip drops the optional fields it was not given)
    expect(JSON.parse(JSON.stringify(u))).toEqual({
      id: "IND-069",
      name: "Shree Ganesh Textiles",
      email: "shree@gmail.com",
      ownerName: "",
      area: "",
      contactPerson: "",
      mobile: "",
      consentNumber: "",
      permittedKLD: 0,
      etpCapacity: 0,
      roCapacity: 0,
      meeCapacity: 0,
      status: "pending",
      cetpId: null,
      isIndividualETP: true,
      complianceScore: NEW_UNIT_COMPLIANCE_SCORE,
      registrationCompletedAt: null,
      lastReadingAt: null,
      alertsCount: 0,
      registeredAt: NOW,
    });
  });

  it("the Monitoring Body's registration keeps every field it gave, as before", () => {
    const u = buildNewUnit(
      "IND-070",
      {
        name: "Pali Road Processors",
        email: "unit@test.local",
        ownerName: "Ravi Kumar",
        area: "Balotra",
        mobile: "9876543210",
        consentNumber: "2026/TEST/1",
        permittedKLD: 450,
        etpCapacity: 500,
        roCapacity: 300,
        meeCapacity: 100,
        maxEffluentGeneration: 450,
        misId: "69197",
        authorisedQuantityKg: 15420,
        authorisedSourceQuantity: 15.42,
        authorisedSourceUnit: "MT",
        authorisedPeriod: "PER_ANNUM",
        saltAuthorisedQuantity: 500,
        saltAuthorisedUnit: "KG",
        saltAuthorisedKg: 500,
        saltAuthorisedPeriod: "PER_DAY",
        registrationComplete: true,
      },
      NOW,
    );
    expect(u).toMatchObject({ contactPerson: "Ravi Kumar", permittedKLD: 450, misId: "69197", registrationCompletedAt: NOW, status: "pending" });
    expect([u.authorisedPeriod, u.saltAuthorisedQuantity, u.saltAuthorisedUnit, u.saltAuthorisedKg, u.saltAuthorisedPeriod]).toEqual(["PER_ANNUM", 500, "KG", 500, "PER_DAY"]);
    expect("registrationComplete" in u).toBe(false);
  });

  it("an empty MIS ID is left out, so readers fall back to the unit id", () => {
    expect("misId" in JSON.parse(JSON.stringify(buildNewUnit("IND-071", { name: "AB", email: "a@gmail.com", misId: "" }, NOW)))).toBe(false);
  });

  it("the stored slice has every list, so loading it can never fail", () => {
    const slice = buildNewUnitSlice(buildNewUnit("IND-069", { name: "X Y", email: "x@gmail.com" }, NOW));
    expect([slice.readings, slice.etpEntries, slice.approvals, slice.alerts]).toEqual([[], [], [], []]);
    expect(slice.compliance).toEqual(buildComplianceRecord({ id: "IND-069", name: "X Y", cetpId: null }));
    expect(slice.compliance).toMatchObject({ industryId: "IND-069", industryName: "X Y", score: 75, status: "warning", submissionRate: 0, alertCount: 0 });
    const merged = mergeSlices([JSON.parse(JSON.stringify(slice))]);
    expect(merged.industries.map((i) => i.id)).toEqual(["IND-069"]);
    expect(merged.compliance).toHaveLength(1);
  });
});

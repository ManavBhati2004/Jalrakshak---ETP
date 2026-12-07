import { describe, it, expect } from "vitest";
import {
  round2,
  kgToMt,
  meterTotal,
  groupGrandTotals,
  closingBalance,
  dispatchNeedsManifest,
  resolveCarryForward,
  cumulativeDispatch,
  authorisedQuantityWarning,
  authorisationUsage,
  authorisedQuantities,
  sludgeAuthorisation,
  saltAuthorisation,
  formatAuthorisation,
  sludgeUsageLimitKg,
  legacySludgePerDay,
  mtToKg,
  toCanonicalKg,
  parseDailyValue,
  previousCalendarDay,
  dateRangeValid,
  entryMeterTotal,
  entryEnergyTotal,
  validateEntryDate,
  localDateString,
  MIN_ENTRY_DATE,
  entryCustomTotal,
  entryCustomReading,
  carriedCustomFinal,
  carriedCustomSource,
  baselineAwareInitial,
  activeBaseline,
  inBaselineSequence,
  latestMeterReading,
  meterKeyOf,
  type MeterBaseline,
  issueDocId,
  lastIssueSeq,
  openIssueFor,
  istDateString,
  baselinesFrom,
  roStage34Required,
  isOptionalWaterMeter,
  deriveWaterFigures,
  customColumnUnit,
  meterRowStatus,
  toMeterReading,
  carriedCtRatio,
  carriedMeterSource,
  isRealReading,
  savedDayInitial,
} from "./etp-calc";
import type { EtpEntry, MeterIssue } from "@/lib/types";
import { DAILY_MAX_VALUE } from "@/lib/constants";

/* ---------------- Numeric validation (master §19.1) ---------------- */
describe("parseDailyValue — numeric standard (≤7 int, ≤2 decimals)", () => {
  it("accepts 0, 0.0, 9999999.99", () => {
    expect(parseDailyValue("0").value).toBe(0);
    expect(parseDailyValue("0.0").value).toBe(0);
    expect(parseDailyValue("9999999.9").value).toBe(9999999.9);
    expect(parseDailyValue("9999999.99").value).toBe(9999999.99);
  });
  it("rejects 10000000.0 (>7 integer digits / over max)", () => {
    expect(parseDailyValue("10000000.0").error).toBeDefined();
  });
  it("accepts two decimals — the client's readings (2308.16, 125.25, 586.75)", () => {
    expect(parseDailyValue("12.34").value).toBe(12.34);
    expect(parseDailyValue("2308.16").value).toBe(2308.16);
    expect(parseDailyValue("125.25").value).toBe(125.25);
    expect(parseDailyValue("586.75").value).toBe(586.75);
  });
  it("rejects more than two decimals (12.345)", () => {
    expect(parseDailyValue("12.345").error).toBe("TOO_MANY_DECIMALS");
  });
  it("rejects negatives (-1.0)", () => {
    expect(parseDailyValue("-1.0").error).toBeDefined();
  });
  it("rejects scientific notation (1e5)", () => {
    expect(parseDailyValue("1e5").error).toBe("NOT_NUMERIC");
  });
  it("allows an empty intermediate value while typing", () => {
    expect(parseDailyValue("").value).toBeNull();
    expect(parseDailyValue("").error).toBeUndefined();
  });
});

/* ---------------- Water / energy calculation ---------------- */
describe("meterTotal — Final − Initial", () => {
  it("100.0 → 125.5 = 25.5", () => expect(meterTotal(100, 125.5)).toBe(25.5));
  it("equal readings → 0.0", () => expect(meterTotal(125.5, 125.5)).toBe(0));
  it("carry example: prev Final 125.4, new Final 130.2 → 4.8", () => expect(meterTotal(125.4, 130.2)).toBe(4.8));
});

describe("groupGrandTotals — per-sheet, RO excludes the common permeate meter", () => {
  const water = {
    RAW_FRESH_WATER: { initial: 0, final: 10, total: 10 },
    ETP_INLET_ALL_STREAMS: { initial: 0, final: 20, total: 20 },
    TERTIARY_TREATED: { initial: 0, final: 5, total: 5 },
    ETP_DIRECT_REUSE: { initial: 0, final: 5, total: 5 },
    RO_FEED_1_2: { initial: 0, final: 8, total: 8 },
    RO_PERMEATE_COMMON: { initial: 0, final: 6, total: 6 }, // excluded from RO grand total
    RO_REJECT_1_2: { initial: 0, final: 2, total: 2 },
    RO_PERMEATE_3_4: { initial: 0, final: 3, total: 3 },
    RO_REJECT_3_4: { initial: 0, final: 1, total: 1 },
    MEE_FEED: { initial: 0, final: 4, total: 4 },
    MEE_CONDENSATE: { initial: 0, final: 3, total: 3 },
    MEE_REJECT: { initial: 0, final: 1, total: 1 },
  };
  it("daily = 10+20+5+5 = 40", () => expect(groupGrandTotals(water).daily).toBe(40));
  it("ro = 8+2+3+1 = 14 (permeate common 6 excluded)", () => expect(groupGrandTotals(water).ro).toBe(14));
  it("mee = 4+3+1 = 8", () => expect(groupGrandTotals(water).mee).toBe(8));
});

/* ---------------- Sludge / salt ledger ---------------- */
describe("closingBalance = Opening + Generation − Dispatch", () => {
  it("1920 + 1885 − 960 = 2845", () => expect(closingBalance(1920, 1885, 960)).toBe(2845));
  it("100.0 + 20.5 − 5.0 = 115.5", () => expect(closingBalance(100, 20.5, 5)).toBe(115.5));
});

describe("dispatch validation", () => {
  it("dispatch>0 without manifest blocks", () => expect(dispatchNeedsManifest(10, "", "2026-08-14")).toBe(true));
  it("dispatch>0 without disposal date blocks", () => expect(dispatchNeedsManifest(10, "MF-1", "")).toBe(true));
  it("whitespace manifest does not satisfy", () => expect(dispatchNeedsManifest(10, "   ", "2026-08-14")).toBe(true));
  it("dispatch 0 without manifest/date is valid", () => expect(dispatchNeedsManifest(0, "", "")).toBe(false));
  it("a disposal beyond the stock on record is allowed: the closing simply goes below zero", () =>
    expect(closingBalance(100, 0, 130)).toBe(-30));
});

/* ---------------- Quantity conversion ---------------- */
describe("MT → kg conversion (no double-convert)", () => {
  it("1 MT → 1000 kg", () => expect(mtToKg(1)).toBe(1000));
  it("1.25 MT → 1250 kg", () => expect(mtToKg(1.25)).toBe(1250));
  it("500 kg stays 500 kg", () => expect(toCanonicalKg(500, "KG")).toBe(500));
  it("15.42 MT → 15420 kg", () => expect(toCanonicalKg(15.42, "MT")).toBe(15420));
});

/* ---------------- Carry-forward + continuity ---------------- */
const mkEntry = (industryId: string, date: string, sludgeDispatch = 0, status: EtpEntry["status"] = "approved", entryStatus: EtpEntry["entryStatus"] = "SUBMITTED"): EtpEntry => ({
  id: `E-${date}`,
  industryId,
  industryName: "X",
  date,
  freshWaterConsumption: 0,
  etpInlet: 0,
  etpOutlet: 0,
  etpReuse: 0,
  roInlet: 0,
  roReject: 0,
  roPermeate: 0,
  sludgeToTSDF: 0,
  totalWaterIntake: 0,
  unit: "KL",
  status,
  submittedAt: `${date}T09:00:00.000Z`,
  water: { RAW_FRESH_WATER: { initial: 100, final: 125, total: 25 } },
  sludge: { opening: 0, generation: 0, dateOfDisposal: "", dispatch: sludgeDispatch, manifestNo: "", closing: 0, remark: "" },
  entryStatus,
});

describe("resolveCarryForward — immediately-previous day only", () => {
  it("first-ever entry (no priors) is a baseline", () => {
    const cf = resolveCarryForward([], "IND-1", "2026-08-14");
    expect(cf.isFirstEver).toBe(true);
    expect(cf.missingPriorDay).toBe(false);
  });
  it("consecutive day carries from yesterday", () => {
    const cf = resolveCarryForward([mkEntry("IND-1", "2026-08-13")], "IND-1", "2026-08-14");
    expect(cf.priorDay?.date).toBe("2026-08-13");
    expect(cf.missingPriorDay).toBe(false);
  });
  it("gap (prior entries exist but not yesterday) → missingPriorDay", () => {
    const cf = resolveCarryForward([mkEntry("IND-1", "2026-08-01")], "IND-1", "2026-08-14");
    expect(cf.priorDay).toBeUndefined();
    expect(cf.missingPriorDay).toBe(true);
  });
  it("crosses a month boundary", () => {
    const cf = resolveCarryForward([mkEntry("IND-1", "2026-07-31")], "IND-1", "2026-08-01");
    expect(cf.priorDay?.date).toBe("2026-07-31");
  });
  it("previousCalendarDay handles year boundary", () => {
    expect(previousCalendarDay("2026-01-01")).toBe("2025-12-31");
  });
});

/* ---------------- Authorisation usage ---------------- */
describe("savedDayInitial — the Initial a saved day shows", () => {
  const filed = { entryStatus: "SUBMITTED" } as const;
  const draft = { entryStatus: "DRAFT" } as const;

  it("keeps what a filed day recorded, even where the carry now differs", () => {
    expect(savedDayInitial(filed, 120, 150)).toBe(120);
  });
  it("a draft follows the carry, so a stale copy is never locked in and filed", () => {
    expect(savedDayInitial(draft, 120, 150)).toBe(150);
    expect(savedDayInitial(draft, 0, 150)).toBe(150); // the false 0 an old blank Final left behind
  });
  it("keeps a first reading typed with nothing to carry from", () => {
    expect(savedDayInitial(draft, 100, null)).toBe(100);
    expect(savedDayInitial(draft, 100, undefined)).toBe(100);
  });
  it("a legacy entry with no status counts as filed", () => {
    expect(savedDayInitial({ entryStatus: undefined }, 120, 150)).toBe(120);
  });
  it("a day with nothing saved takes the carry, or nothing", () => {
    expect(savedDayInitial(undefined, undefined, 150)).toBe(150);
    expect(savedDayInitial(undefined, undefined, undefined)).toBeNull();
    expect(savedDayInitial(draft, null, 150)).toBe(150);
  });
});

describe("authorised quantities — per day and per year", () => {
  const legacy = { authorisedQuantityKg: 15420, authorisedSourceQuantity: 15.42, authorisedSourceUnit: "MT" as const };

  it("a unit from before the split has its one quantity as per year, and no per day", () => {
    expect(authorisedQuantities(legacy)).toEqual({ perDay: null, perYear: { quantity: 15.42, unit: "MT", kg: 15420 } });
    expect(authorisedQuantities({ authorisedQuantityKg: 15420 }).perYear).toEqual({ quantity: 15420, unit: "KG", kg: 15420 });
    expect(authorisedQuantities({ authorisedSourceQuantity: 2, authorisedSourceUnit: "MT" }).perYear?.kg).toBe(2000);
  });

  it("each is kept in its own unit, and neither is derived from the other", () => {
    const q = authorisedQuantities({ authorisedPerDayQuantity: 50, authorisedPerDayUnit: "KG", authorisedPerDayKg: 50 });
    expect(q).toEqual({ perDay: { quantity: 50, unit: "KG", kg: 50 }, perYear: null });
    expect(authorisedQuantities(null)).toEqual({ perDay: null, perYear: null });
  });

  it("the per-day figure v49 recorded is still shown, as a note", () => {
    expect(legacySludgePerDay({ ...legacy, authorisedPerDayQuantity: 50, authorisedPerDayUnit: "KG", authorisedPerDayKg: 50 })).toBe("50 KG per day");
    expect(legacySludgePerDay(legacy)).toBeNull();
  });
});

describe("sludge and MEE salt authorisations — quantity, unit and period", () => {
  const legacy = { authorisedQuantityKg: 15420, authorisedSourceQuantity: 15.42, authorisedSourceUnit: "MT" as const };

  it("a sludge figure from before periods existed is per annum - no data is rewritten", () => {
    expect(sludgeAuthorisation(legacy)).toEqual({ quantity: 15.42, unit: "MT", kg: 15420, period: "PER_ANNUM" });
    expect(formatAuthorisation(sludgeAuthorisation(legacy))).toBe("15.42 MT / Per Annum");
  });

  it("each keeps its own quantity, unit and period", () => {
    const unit = {
      authorisedQuantityKg: 1500, authorisedSourceQuantity: 1.5, authorisedSourceUnit: "MT" as const, authorisedPeriod: "PER_ANNUM" as const,
      saltAuthorisedKg: 500, saltAuthorisedQuantity: 500, saltAuthorisedUnit: "KG" as const, saltAuthorisedPeriod: "PER_DAY" as const,
    };
    expect(formatAuthorisation(sludgeAuthorisation(unit))).toBe("1.5 MT / Per Annum");
    expect(formatAuthorisation(saltAuthorisation(unit))).toBe("500 KG / Per Day");
    expect(formatAuthorisation(saltAuthorisation(unit), "MT")).toBe("0.5 MT / Per Day");
    expect(formatAuthorisation(sludgeAuthorisation({ authorisedSourceQuantity: 1500, authorisedSourceUnit: "KG", authorisedQuantityKg: 1500 }))).toBe("1,500 KG / Per Annum");
  });

  it("none on record reads as Pending, or the caller's word", () => {
    expect(saltAuthorisation({})).toBeNull();
    expect(saltAuthorisation(null)).toBeNull();
    expect(formatAuthorisation(saltAuthorisation({}))).toBe("Pending");
    expect(formatAuthorisation(null, "MT", "Not configured")).toBe("Not configured");
    expect(saltAuthorisation({ saltAuthorisedQuantity: 0, saltAuthorisedUnit: "KG", saltAuthorisedKg: 0 })).toBeNull();
  });

  it("the sludge usage check uses a per-annum figure only, never multiplying a per-day one up", () => {
    expect(sludgeUsageLimitKg(legacy)).toBe(15420);
    expect(sludgeUsageLimitKg({ ...legacy, authorisedPeriod: "PER_ANNUM" })).toBe(15420);
    expect(sludgeUsageLimitKg({ ...legacy, authorisedPeriod: "PER_DAY" })).toBeUndefined();
    expect(sludgeUsageLimitKg({})).toBeUndefined();
    // unchanged for every unit on record today: the warning compares against the same kg
    for (const used of [0, 12335, 12336, 15420, 20000]) {
      expect(authorisedQuantityWarning(used, sludgeUsageLimitKg(legacy))).toBe(authorisedQuantityWarning(used, legacy.authorisedQuantityKg));
    }
  });
});

describe("cumulativeDispatch + warning", () => {
  const entries = [
    mkEntry("IND-1", "2026-08-10", 5000),
    mkEntry("IND-1", "2026-08-11", 7000),
    mkEntry("IND-1", "2026-08-12", 2000, "approved", "DRAFT"), // draft excluded
    mkEntry("IND-2", "2026-08-11", 9999), // other tenant excluded
  ];
  it("sums submitted/approved dispatch for the unit, excluding drafts & other tenants", () => {
    expect(cumulativeDispatch(entries, "IND-1", "sludge")).toBe(12000);
  });
  it("respects the validity window", () => {
    expect(cumulativeDispatch(entries, "IND-1", "sludge", "2026-08-11", "2026-08-31")).toBe(7000);
  });
  it("warning: none below threshold, approaching ≥80%, exceeded ≥100%", () => {
    expect(authorisedQuantityWarning(1000, 15420)).toBe("none");
    expect(authorisedQuantityWarning(12400, 15420)).toBe("approaching"); // ~80.4%
    expect(authorisedQuantityWarning(15420, 15420)).toBe("exceeded");
  });
  it("no warning when authorisation is not configured", () => {
    expect(authorisedQuantityWarning(9999, undefined)).toBe("none");
    expect(authorisationUsage(9999, undefined).configured).toBe(false);
  });
});

describe("dateRangeValid", () => {
  it("from ≤ to is valid", () => expect(dateRangeValid("2026-01-01", "2026-12-31")).toBe(true));
  it("from > to is invalid", () => expect(dateRangeValid("2026-12-31", "2026-01-01")).toBe(false));
});

/* ---------------- Hardening: coercion, guards, MT, draft-exclusion ---------------- */
describe("round2 — two-decimal standard, coerces & guards non-finite", () => {
  it("keeps the second decimal", () => {
    expect(round2(2308.16)).toBe(2308.16);
    expect(round2(125.25)).toBe(125.25);
    expect(round2(586.75)).toBe(586.75);
  });
  it("rounds away the third decimal", () => {
    expect(round2(12.345)).toBe(12.35);
    expect(round2(12.344)).toBe(12.34);
  });
  it("survives floating-point drift", () => {
    expect(round2(0.1 + 0.2)).toBe(0.3);
    expect(round2(1.005 * 100 / 100)).toBe(1.01);
  });
  it("coerces numeric strings", () => expect(round2("125.44" as unknown as number)).toBe(125.44));
  it("NaN → 0", () => expect(round2(NaN)).toBe(0));
  it("Infinity → 0", () => expect(round2(Infinity)).toBe(0));
  it("non-numeric string → 0", () => expect(round2("abc" as unknown as number)).toBe(0));
});

describe("kgToMt — single source of truth (3-dp MT)", () => {
  it("15420 kg → 15.42 MT", () => expect(kgToMt(15420)).toBe(15.42));
  it("1234.5 kg → 1.235 MT", () => expect(kgToMt(1234.5)).toBe(1.235));
  it("0 / garbage → 0", () => expect(kgToMt(NaN)).toBe(0));
});

describe("reduces coerce stringy totals instead of concatenating", () => {
  it("groupGrandTotals sums string totals numerically (500+20=520, not '050020')", () => {
    const water = {
      RAW_FRESH_WATER: { initial: 0, final: 500, total: "500" as unknown as number },
      ETP_INLET_ALL_STREAMS: { initial: 0, final: 20, total: "20" as unknown as number },
    };
    expect(groupGrandTotals(water).daily).toBe(520);
  });
  it("cumulativeDispatch sums string dispatch numerically", () => {
    const e: EtpEntry = {
      id: "E-1", industryId: "IND-1", industryName: "X", date: "2026-08-10",
      freshWaterConsumption: 0, etpInlet: 0, etpOutlet: 0, etpReuse: 0, roInlet: 0, roReject: 0, roPermeate: 0,
      sludgeToTSDF: 0, totalWaterIntake: 0, unit: "KL", status: "approved", submittedAt: "x",
      sludge: { opening: 0, generation: 0, dateOfDisposal: "", dispatch: "600" as unknown as number, manifestNo: "", closing: 0, remark: "" },
      entryStatus: "SUBMITTED",
    };
    expect(cumulativeDispatch([e, { ...e, id: "E-2", sludge: { ...e.sludge!, dispatch: "700" as unknown as number } }], "IND-1", "sludge")).toBe(1300);
  });
});

describe("resolveCarryForward — drafts/rejected are NOT valid priors", () => {
  const draft = (date: string): EtpEntry => ({
    id: `E-${date}`, industryId: "IND-1", industryName: "X", date,
    freshWaterConsumption: 0, etpInlet: 0, etpOutlet: 0, etpReuse: 0, roInlet: 0, roReject: 0, roPermeate: 0,
    sludgeToTSDF: 0, totalWaterIntake: 0, unit: "KL", status: "pending", submittedAt: "x",
    water: { RAW_FRESH_WATER: { initial: 0, final: 5, total: 5 } }, entryStatus: "DRAFT",
  });
  it("a DRAFT yesterday does not satisfy continuity and is treated as no prior", () => {
    const cf = resolveCarryForward([draft("2026-08-13")], "IND-1", "2026-08-14");
    expect(cf.priorDay).toBeUndefined();
    expect(cf.isFirstEver).toBe(true); // the only entry is a draft → still a baseline
    expect(cf.missingPriorDay).toBe(false);
  });
  it("a SUBMITTED yesterday still carries", () => {
    const cf = resolveCarryForward([{ ...draft("2026-08-13"), entryStatus: "SUBMITTED", status: "approved" }], "IND-1", "2026-08-14");
    expect(cf.priorDay?.date).toBe("2026-08-13");
  });
});

/* ============================================================================
   MEE parameters as first-class monitored values. They carry no `legacyKey`, so
   they are reachable ONLY via entry.water[code] — never a legacy scalar.
   ========================================================================== */
describe("entryMeterTotal / entryEnergyTotal — MEE and energy accessors", () => {
  const base = (): EtpEntry => ({
    id: "E-1", industryId: "IND-1", industryName: "X", date: "2026-07-01",
    freshWaterConsumption: 0, etpInlet: 0, etpOutlet: 0, etpReuse: 0, roInlet: 0, roReject: 0, roPermeate: 0,
    sludgeToTSDF: 0, totalWaterIntake: 0, unit: "KL", status: "approved", submittedAt: "x", entryStatus: "SUBMITTED",
  });

  it("reads each MEE meter's daily total", () => {
    const e: EtpEntry = { ...base(), water: {
      MEE_FEED: { initial: 10, final: 15, total: 5 },
      MEE_CONDENSATE: { initial: 3, final: 6.5, total: 3.5 },
      MEE_REJECT: { initial: 0, final: 1.2, total: 1.2 },
    } };
    expect(entryMeterTotal(e, "MEE_FEED")).toBe(5);
    expect(entryMeterTotal(e, "MEE_CONDENSATE")).toBe(3.5);
    expect(entryMeterTotal(e, "MEE_REJECT")).toBe(1.2);
  });

  it("returns null — NOT 0 — for a meter the entry never recorded", () => {
    // Older entries predate these meters; reporting a fabricated 0 would be a false reading.
    const e: EtpEntry = { ...base(), water: { RAW_FRESH_WATER: { initial: 0, final: 1, total: 1 } } };
    expect(entryMeterTotal(e, "MEE_FEED")).toBeNull();
    expect(entryMeterTotal(e, "MEE_CONDENSATE")).toBeNull();
  });

  it("returns null when the entry has no water block at all (legacy record)", () => {
    expect(entryMeterTotal(base(), "MEE_FEED")).toBeNull();
    expect(entryEnergyTotal(base(), "ETP_POWER")).toBeNull();
  });

  it("distinguishes a genuine zero reading from a missing one", () => {
    const e: EtpEntry = { ...base(), water: { MEE_REJECT: { initial: 4, final: 4, total: 0 } } };
    expect(entryMeterTotal(e, "MEE_REJECT")).toBe(0);
    expect(entryMeterTotal(e, "MEE_FEED")).toBeNull();
  });

  it("reads energy meters at the two-decimal daily standard", () => {
    // The fixture carries a THIRD decimal on purpose: asserting 151.55 against a 151.55
    // fixture would still pass if the rounding were removed entirely.
    const e: EtpEntry = { ...base(), energy: { ETP_POWER: { initial: 100, final: 251.555, total: 151.555 } } };
    expect(entryEnergyTotal(e, "ETP_POWER")).toBe(151.56);
  });
});

/* ============================================================================
   Custom columns as operator-defined METERS. Two eras coexist forever: entries
   filed before the change hold only a scalar daily total, newer ones hold a full
   Initial/Final/Total. Nothing may fabricate an Initial for the older ones, and
   nothing may report an unrecorded column as a measured 0.
   ========================================================================== */
describe("custom columns — meter accessors across both storage eras", () => {
  const base = (over: Partial<EtpEntry> = {}): EtpEntry => ({
    id: "E-1", industryId: "IND-1", industryName: "X", date: "2026-07-10",
    freshWaterConsumption: 0, etpInlet: 0, etpOutlet: 0, etpReuse: 0, roInlet: 0, roReject: 0, roPermeate: 0,
    sludgeToTSDF: 0, totalWaterIntake: 0, unit: "KL", status: "approved", submittedAt: "x", entryStatus: "SUBMITTED",
    ...over,
  });

  it("reads the meter total when the column was filed as a meter", () => {
    const e = base({ customMeters: { "CC-A": { initial: 120, final: 145.5, total: 25.5 } }, custom: { "CC-A": 25.5 } });
    expect(entryCustomTotal(e, "CC-A")).toBe(25.5);
    expect(entryCustomReading(e, "CC-A")).toEqual({ initial: 120, final: 145.5, total: 25.5 });
  });

  it("falls back to the legacy scalar so already-filed values never vanish", () => {
    // The pre-change shape: one typed number, no Initial/Final. This is live production data.
    const e = base({ custom: { "CC-A": 42 } });
    expect(entryCustomTotal(e, "CC-A")).toBe(42);
    // ...but it exposes NO meter reading: those positions were never measured.
    expect(entryCustomReading(e, "CC-A")).toBeNull();
  });

  it("prefers the meter total over a stale scalar", () => {
    const e = base({ customMeters: { "CC-A": { initial: 10, final: 30, total: 20 } }, custom: { "CC-A": 999 } });
    expect(entryCustomTotal(e, "CC-A")).toBe(20);
  });

  it("returns null — NOT 0 — for a column the day never recorded", () => {
    expect(entryCustomTotal(base(), "CC-A")).toBeNull();
    expect(entryCustomTotal(base({ custom: { "CC-A": null } }), "CC-A")).toBeNull();
    expect(entryCustomTotal(base({ customMeters: {} }), "CC-A")).toBeNull();
    expect(entryCustomTotal(base({ custom: { "CC-B": 5 } }), "CC-A")).toBeNull();
  });

  it("distinguishes a genuine zero reading from a missing one", () => {
    const e = base({ customMeters: { "CC-A": { initial: 4, final: 4, total: 0 } }, custom: { "CC-A": 0 } });
    expect(entryCustomTotal(e, "CC-A")).toBe(0);
    expect(entryCustomTotal(e, "CC-B")).toBeNull();
  });

  it("rounds to the two-decimal daily standard", () => {
    expect(entryCustomTotal(base({ custom: { "CC-A": 151.55 } }), "CC-A")).toBe(151.55);
    expect(entryCustomTotal(base({ custom: { "CC-A": 151.555 } }), "CC-A")).toBe(151.56);
  });
});

describe("carriedCustomFinal — per-column carry-forward baseline", () => {
  const day = (date: string, over: Partial<EtpEntry> = {}): EtpEntry => ({
    id: `E-${date}`, industryId: "IND-1", industryName: "X", date,
    freshWaterConsumption: 0, etpInlet: 0, etpOutlet: 0, etpReuse: 0, roInlet: 0, roReject: 0, roPermeate: 0,
    sludgeToTSDF: 0, totalWaterIntake: 0, unit: "KL", status: "approved", submittedAt: "x", entryStatus: "SUBMITTED",
    ...over,
  });
  const withMeter = (date: string, final: number, over: Partial<EtpEntry> = {}) =>
    day(date, { customMeters: { "CC-A": { initial: 0, final, total: final } }, ...over });

  it("carries the previous day's Final", () => {
    const entries = [withMeter("2026-07-09", 145.5)];
    expect(carriedCustomFinal(entries, "IND-1", "2026-07-10", "CC-A")).toBe(145.5);
  });

  it("skips days that recorded nothing for THIS column", () => {
    // A blank column files no reading, so gaps are normal - the baseline is the last real one.
    const entries = [withMeter("2026-07-05", 100), day("2026-07-08"), day("2026-07-09")];
    expect(carriedCustomFinal(entries, "IND-1", "2026-07-10", "CC-A")).toBe(100);
  });

  it("never carries from a legacy scalar — that is a daily quantity, not a meter position", () => {
    const entries = [day("2026-07-09", { custom: { "CC-A": 42 } })];
    expect(carriedCustomFinal(entries, "IND-1", "2026-07-10", "CC-A")).toBeNull();
  });

  it("carries from a draft or rejected day too, exactly as water and energy do", () => {
    expect(carriedCustomFinal([withMeter("2026-07-09", 80, { entryStatus: "DRAFT" })], "IND-1", "2026-07-10", "CC-A")).toBe(80);
    expect(carriedCustomFinal([withMeter("2026-07-09", 80, { status: "rejected" })], "IND-1", "2026-07-10", "CC-A")).toBe(80);
  });

  it("never reads another unit's entries, or today's, or the future", () => {
    expect(carriedCustomFinal([withMeter("2026-07-09", 80, { industryId: "IND-2" })], "IND-1", "2026-07-10", "CC-A")).toBeNull();
    expect(carriedCustomFinal([withMeter("2026-07-10", 80)], "IND-1", "2026-07-10", "CC-A")).toBeNull();
    expect(carriedCustomFinal([withMeter("2026-07-11", 80)], "IND-1", "2026-07-10", "CC-A")).toBeNull();
  });

  it("returns null for the first-ever entry and for an unknown column", () => {
    expect(carriedCustomFinal([], "IND-1", "2026-07-10", "CC-A")).toBeNull();
    expect(carriedCustomFinal([withMeter("2026-07-09", 80)], "IND-1", "2026-07-10", "CC-ZZZ")).toBeNull();
  });

  it("a genuine 0 Final is still a valid baseline", () => {
    expect(carriedCustomFinal([withMeter("2026-07-09", 0)], "IND-1", "2026-07-10", "CC-A")).toBe(0);
  });
});

describe("custom columns share the meter row rules and unit defaulting", () => {
  it("Total = Final − Initial, via the same builder the water meters use", () => {
    expect(toMeterReading(120, 145.5)).toEqual({ initial: 120, final: 145.5, total: 25.5 });
  });

  it("a carried Initial with a blank Final is incomplete, not an error", () => {
    // Custom columns are deliberately excluded from the submit-blocking `incomplete` gate:
    // the Initial is auto-carried, so this is the state of every untouched column.
    expect(meterRowStatus("120", "")).toMatchObject({ incomplete: true, belowInitial: false });
  });

  it("a Final below the Initial is a real error", () => {
    expect(meterRowStatus("120", "119")).toMatchObject({ belowInitial: true });
  });

  it("both blank is neither", () => {
    expect(meterRowStatus("", "")).toMatchObject({ incomplete: false, belowInitial: false, total: 0 });
  });

  it("defaults the unit for columns defined before units existed", () => {
    expect(customColumnUnit({})).toBe("M3");
    expect(customColumnUnit({ unit: "" })).toBe("M3");
    expect(customColumnUnit({ unit: "  " })).toBe("M3");
    expect(customColumnUnit({ unit: "Kwh" })).toBe("Kwh");
  });
});

/* ============================================================================
   Entry-date validation. Any PAST date is a legitimate reading date - a missed
   day may be backfilled and a filed day corrected - but the future is not a
   reading yet. `today` is injected so these assertions never depend on a clock.
   ========================================================================== */
describe("validateEntryDate", () => {
  const TODAY = "2026-10-01";
  const ok = (d: string) => validateEntryDate(d, TODAY).ok;
  const err = (d: string) => {
    const r = validateEntryDate(d, TODAY);
    return r.ok ? null : r.error;
  };

  it("accepts today", () => {
    expect(ok(TODAY)).toBe(true);
  });

  it("accepts the previous day, previous month, previous year and older", () => {
    expect(ok("2026-09-30")).toBe(true); // yesterday, across a month boundary
    expect(ok("2026-09-15")).toBe(true); // previous month
    expect(ok("2026-08-10")).toBe(true); // two months back
    expect(ok("2025-12-31")).toBe(true); // previous year
    expect(ok("2024-03-07")).toBe(true); // years back
  });

  it("rejects the future, including tomorrow", () => {
    expect(err("2026-10-02")).toBe("FUTURE");
    expect(err("2026-11-01")).toBe("FUTURE");
    expect(err("2027-01-01")).toBe("FUTURE");
  });

  it("requires a date", () => {
    expect(err("")).toBe("REQUIRED");
    expect(err("   ")).toBe("REQUIRED");
  });

  it("rejects anything that is not YYYY-MM-DD", () => {
    // Guards the store against a hand-crafted payload, since there is no server to re-check it.
    expect(err("30-09-2026")).toBe("MALFORMED");
    expect(err("2026-9-30")).toBe("MALFORMED");
    expect(err("2026/09/30")).toBe("MALFORMED");
    expect(err("not-a-date")).toBe("MALFORMED");
    expect(err("2026-09-30T00:00:00Z")).toBe("MALFORMED");
  });

  it("rejects well-formed dates that do not exist", () => {
    expect(err("2026-02-30")).toBe("NOT_A_REAL_DATE");
    expect(err("2026-13-01")).toBe("NOT_A_REAL_DATE");
    expect(err("2026-00-10")).toBe("NOT_A_REAL_DATE");
    expect(err("2026-04-31")).toBe("NOT_A_REAL_DATE");
  });

  it("accepts a real leap day and rejects a fake one", () => {
    expect(validateEntryDate("2028-02-29", "2028-03-01").ok).toBe(true);
    expect(err("2026-02-29")).toBe("NOT_A_REAL_DATE");
  });

  it("floors absurdly old dates as typos", () => {
    expect(err("1999-12-31")).toBe("TOO_OLD");
    expect(err("0202-09-30")).toBe("TOO_OLD");
    expect(ok(MIN_ENTRY_DATE)).toBe(true);
  });

  it("carries a message for every rejection", () => {
    for (const bad of ["", "nope", "2026-02-30", "2026-12-31", "1999-01-01"]) {
      const r = validateEntryDate(bad, TODAY);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.message.length).toBeGreaterThan(0);
    }
  });
});

describe("localDateString", () => {
  it("formats a date as the LOCAL calendar day, never shifted by timezone", () => {
    // Built from local parts, so whatever zone the suite runs in, the day is the local one.
    const d = new Date(2026, 8, 30, 23, 30); // 30 Sep 2026, 23:30 local
    expect(localDateString(d)).toBe("2026-09-30");
  });

  it("pads single-digit months and days", () => {
    expect(localDateString(new Date(2026, 0, 5))).toBe("2026-01-05");
  });

  it("agrees with the local getters at the very start of a day", () => {
    const d = new Date(2026, 9, 1, 0, 0, 0);
    expect(localDateString(d)).toBe("2026-10-01");
  });
});

/* ============================================================================
   The two-decimal standard end to end: a reading entered as 2308.16 must keep
   both decimals through the meter maths, the ledgers and the group totals.
   ========================================================================== */
describe("two-decimal standard flows through the meter and ledger maths", () => {
  it("meterTotal keeps the second decimal", () => {
    expect(meterTotal(2308.16, 2400.41)).toBe(92.25);
    expect(meterTotal(100, 125.25)).toBe(25.25);
  });

  it("toMeterReading stores all three figures at 2 dp", () => {
    expect(toMeterReading(2308.16, 2894.91)).toEqual({ initial: 2308.16, final: 2894.91, total: 586.75 });
  });

  it("closingBalance keeps the second decimal on kg ledgers", () => {
    expect(closingBalance(120.55, 30.25, 50.5)).toBe(100.3);
    expect(closingBalance(0, 1234.56, 0)).toBe(1234.56);
  });

  it("group grand totals sum 2-dp meters without drifting", () => {
    const water = {
      RAW_FRESH_WATER: { initial: 0, final: 10.11, total: 10.11 },
      ETP_INLET_ALL_STREAMS: { initial: 0, final: 20.22, total: 20.22 },
      TERTIARY_TREATED: { initial: 0, final: 30.33, total: 30.33 },
      ETP_DIRECT_REUSE: { initial: 0, final: 0.34, total: 0.34 },
    };
    expect(groupGrandTotals(water).daily).toBe(61);
  });

  it("accumulates the client's own readings without 1-dp drift", () => {
    // Through a 1-dp accumulator these three sum to 3020.3 instead of 3020.16 - the failure
    // that would make the regulator workbook's columns stop adding up.
    const water = {
      RAW_FRESH_WATER: { initial: 0, final: 2308.16, total: 2308.16 },
      ETP_INLET_ALL_STREAMS: { initial: 0, final: 125.25, total: 125.25 },
      TERTIARY_TREATED: { initial: 0, final: 586.75, total: 586.75 },
      ETP_DIRECT_REUSE: { initial: 0, final: 0, total: 0 },
    };
    expect(groupGrandTotals(water).daily).toBe(3020.16);
  });

  it("stops truncating a 2-dp kg quantity on registration", () => {
    expect(toCanonicalKg(586.75, "KG")).toBe(586.75); // was 586.8
    expect(toCanonicalKg(15.42, "MT")).toBe(15420);
  });

  it("the ceiling moved with the standard", () => {
    expect(DAILY_MAX_VALUE).toBe(9999999.99);
    expect(parseDailyValue("9999999.99").error).toBeUndefined();
    expect(parseDailyValue("10000000").error).toBeDefined();
  });
});

/* ============================================================================
   Meter reset / resume baselines. A reset starts a NEW reading sequence: old readings
   stay as filed, the first new reading takes its Initial from the baseline, and usage is
   never computed across the reset.
   ========================================================================== */
describe("meter baselines — reset and resume", () => {
  const W = "water:RAW_FRESH_WATER";
  const e = (date: string, final: number, over: Partial<EtpEntry> = {}): EtpEntry => ({
    id: `E-${date}`, industryId: "IND-1", industryName: "X", date,
    freshWaterConsumption: 0, etpInlet: 0, etpOutlet: 0, etpReuse: 0, roInlet: 0, roReject: 0, roPermeate: 0,
    sludgeToTSDF: 0, totalWaterIntake: 0, unit: "KL", status: "approved", submittedAt: `${date}T09:00:00.000Z`,
    entryStatus: "SUBMITTED",
    water: { RAW_FRESH_WATER: { initial: final - 10, final, total: 10 } },
    ...over,
  });
  const base = (newBaseline: number, afterDate: string, effectiveDate: string, order = 1): MeterBaseline =>
    ({ meterKey: W, newBaseline, previousReading: null, afterDate, effectiveDate, order });

  it("spec example 1: 15480, reset to 0, next reading 120 -> usage 120 (not -15360)", () => {
    const b = base(0, "2026-10-14", "2026-10-15");
    const init = baselineAwareInitial([b], W, "2026-10-15", { value: 15480, fromDate: "2026-10-14" });
    expect(init).toMatchObject({ value: 0, source: "baseline" });
    expect(meterTotal(init!.value, 120)).toBe(120);
  });

  it("spec example 2: 15480, resume at 500, next reading 620 -> usage 120", () => {
    const b = base(500, "2026-10-14", "2026-10-15");
    const init = baselineAwareInitial([b], W, "2026-10-15", { value: 15480, fromDate: "2026-10-14" });
    expect(init!.value).toBe(500);
    expect(meterTotal(init!.value, 620)).toBe(120); // the resume value itself is not consumption
  });

  it("a resume value BELOW the old reading is a valid baseline, not a monotonic violation", () => {
    const init = baselineAwareInitial([base(500, "2026-10-14", "2026-10-15")], W, "2026-10-15", { value: 15480, fromDate: "2026-10-14" });
    expect(meterRowStatus(String(init!.value), "620")).toMatchObject({ belowInitial: false, total: 120 });
  });

  it("monotonic validation still applies WITHIN the new sequence", () => {
    const init = baselineAwareInitial([base(500, "2026-10-14", "2026-10-15")], W, "2026-10-15", null);
    expect(meterRowStatus(String(init!.value), "400")).toMatchObject({ belowInitial: true });
  });

  it("after the first new reading, ordinary carry-forward resumes inside the new sequence", () => {
    const b = base(0, "2026-10-14", "2026-10-15");
    // 10-15 was filed on the new meter at 120; 10-16 carries 120, not the baseline.
    expect(baselineAwareInitial([b], W, "2026-10-16", { value: 120, fromDate: "2026-10-15" })).toMatchObject({ value: 120, source: "carry" });
  });

  it("same-day transition, reset day ALREADY filed: that day stays old; the next day starts new", () => {
    const b = base(0, "2026-10-15", "2026-10-15"); // an entry already existed for the 15th
    expect(inBaselineSequence(b, "2026-10-15")).toBe(false);
    expect(baselineAwareInitial([b], W, "2026-10-16", { value: 15480, fromDate: "2026-10-15" })).toMatchObject({ value: 0, source: "baseline" });
  });

  it("same-day transition, reset day NOT yet filed: the reset day itself starts new", () => {
    const b = base(0, "2026-10-14", "2026-10-15");
    expect(inBaselineSequence(b, "2026-10-15")).toBe(true);
  });

  it("a pending DRAFT on the reset day is an old observation and is not moved", () => {
    // latestMeterReading counts drafts, so the reset's afterDate lands on the draft's day.
    const entries = [e("2026-10-14", 15400), e("2026-10-15", 15480, { entryStatus: "DRAFT", status: "pending" })];
    const latest = latestMeterReading(entries, "IND-1", W);
    expect(latest).toEqual({ value: 15480, date: "2026-10-15" });
    const b = base(0, latest!.date, "2026-10-15");
    expect(inBaselineSequence(b, "2026-10-15")).toBe(false);
  });

  it("backfilling a missed day from BEFORE the reset still belongs to the old meter", () => {
    const b = base(0, "2026-10-10", "2026-10-15"); // last reading the 10th, reset on the 15th
    expect(baselineAwareInitial([b], W, "2026-10-12", { value: 15400, fromDate: "2026-10-10" })).toMatchObject({ value: 15400, source: "carry" });
  });

  it("a meter reset twice uses the latest baseline that applies", () => {
    const first = base(0, "2026-10-05", "2026-10-06", 1);
    const second = base(300, "2026-10-12", "2026-10-13", 2);
    expect(baselineAwareInitial([first, second], W, "2026-10-13", { value: 900, fromDate: "2026-10-12" })).toMatchObject({ value: 300 });
    expect(baselineAwareInitial([first, second], W, "2026-10-07", { value: 50, fromDate: "2026-10-06" })).toMatchObject({ value: 50, source: "carry" });
  });

  it("only the targeted meter changes", () => {
    const b = base(0, "2026-10-14", "2026-10-15");
    expect(baselineAwareInitial([b], "water:ETP_INLET_ALL_STREAMS", "2026-10-15", { value: 9000, fromDate: "2026-10-14" })).toMatchObject({ value: 9000, source: "carry" });
    expect(baselineAwareInitial([b], "energy:ETP_POWER", "2026-10-15", { value: 70, fromDate: "2026-10-14" })).toMatchObject({ value: 70, source: "carry" });
  });

  it("works for a custom-column meter", () => {
    const k = meterKeyOf("custom", "CC-ABC");
    const b: MeterBaseline = { meterKey: k, newBaseline: 0, previousReading: 412.5, afterDate: "2026-10-14", effectiveDate: "2026-10-15", order: 1 };
    const entries = [e("2026-10-14", 1, { customMeters: { "CC-ABC": { initial: 400, final: 412.5, total: 12.5 } } })];
    expect(latestMeterReading(entries, "IND-1", k)).toEqual({ value: 412.5, date: "2026-10-14" });
    expect(baselineAwareInitial([b], k, "2026-10-15", carriedCustomSource(entries, "IND-1", "2026-10-15", "CC-ABC"))).toMatchObject({ value: 0, source: "baseline" });
  });

  it("a meter with no prior reading at all still takes the baseline", () => {
    expect(baselineAwareInitial([base(250, "", "2026-10-15")], W, "2026-10-15", null)).toMatchObject({ value: 250 });
  });

  it("no baseline and no carry is the first-ever reading: null, left for the operator", () => {
    expect(baselineAwareInitial([], W, "2026-10-15", null)).toBeNull();
  });

  it("latestMeterReading ignores other units and finds the newest date, not the newest in array order", () => {
    const entries = [e("2026-10-14", 300), e("2026-10-09", 100), e("2026-10-16", 999, { industryId: "IND-2" })];
    expect(latestMeterReading(entries, "IND-1", W)).toEqual({ value: 300, date: "2026-10-14" });
  });

  it("carriedCustomFinal is unchanged by the refactor", () => {
    const entries = [e("2026-10-14", 1, { customMeters: { "CC-ABC": { initial: 0, final: 7.5, total: 7.5 } } })];
    expect(carriedCustomFinal(entries, "IND-1", "2026-10-15", "CC-ABC")).toBe(7.5);
  });

  it("two resets: 15 Oct 0 -> 120, 16 Oct 120 -> 250, resume 500 on the 17th", () => {
    const first = base(0, "2026-10-14", "2026-10-15", 1);
    const second = base(500, "2026-10-16", "2026-10-17", 2);
    // the 16th reopened still belongs to the FIRST new sequence and carries the 15th's Final
    expect(baselineAwareInitial([first, second], W, "2026-10-16", { value: 120, fromDate: "2026-10-15" })).toMatchObject({ value: 120, source: "carry" });
    const init17 = baselineAwareInitial([first, second], W, "2026-10-17", { value: 250, fromDate: "2026-10-16" });
    expect(init17).toMatchObject({ value: 500, source: "baseline" });
    expect(meterTotal(init17!.value, 620)).toBe(120);
    expect(baselineAwareInitial([first, second], W, "2026-10-18", { value: 620, fromDate: "2026-10-17" })).toMatchObject({ value: 620, source: "carry" });
  });

  it("two resolutions with identical dates: the higher issue number wins", () => {
    const reset = base(0, "2026-10-14", "2026-10-15", 1);
    const resume = base(500, "2026-10-14", "2026-10-15", 2);
    expect(baselineAwareInitial([resume, reset], W, "2026-10-15", { value: 15480, fromDate: "2026-10-14" })).toMatchObject({ value: 500 });
  });

  it("a pending entry from before the transition is untouched by it", () => {
    const b = base(0, "2026-10-14", "2026-10-15");
    // the 14th is pending review: it is history of the OLD meter and its day is outside the sequence
    expect(inBaselineSequence(b, "2026-10-14")).toBe(false);
    expect(activeBaseline([b], W, "2026-10-14")).toBeUndefined();
  });
});

describe("meter issue ids and baselines from stored issues", () => {
  const issue = (over: Partial<MeterIssue> = {}): MeterIssue => ({
    id: "water.RAW_FRESH_WATER.1", industryId: "IND-1", meterKey: "water:RAW_FRESH_WATER", seq: 1,
    meterLabel: "Raw", unit: "M3", reportedReading: 15480, reportedReadingDate: "2026-10-14",
    description: "Dial stuck", status: "RESOLVED", reporterUid: "op", reporterEmail: "op@x.in",
    createdAt: "2026-10-15T04:00:00.000Z", resolution: "RESET", newBaseline: 0, previousReading: 15480,
    afterDate: "2026-10-14", resolvedAt: "2026-10-15T06:00:00.000Z", resolvedByUid: "mb", resolvedByEmail: "mb@x.in",
    ...over,
  });

  it("issueDocId has no ':' and ends in the issue number", () => {
    expect(issueDocId("water:RAW_FRESH_WATER", 3)).toBe("water.RAW_FRESH_WATER.3");
    expect(issueDocId("custom:CC-MGX1A2", 1)).toBe("custom.CC-MGX1A2.1");
  });

  it("lastIssueSeq / openIssueFor look at one meter only", () => {
    const list = [issue({ seq: 1 }), issue({ seq: 2, status: "OPEN" }), issue({ meterKey: "energy:ETP_POWER", seq: 7, status: "OPEN" })];
    expect(lastIssueSeq(list, "water:RAW_FRESH_WATER")).toBe(2);
    expect(lastIssueSeq(list, "water:MEE_FEED")).toBe(0);
    expect(openIssueFor(list, "water:RAW_FRESH_WATER")?.seq).toBe(2);
    expect(openIssueFor(list, "water:MEE_FEED")).toBeUndefined();
  });

  it("istDateString uses the plant's zone (IST), not the viewer's", () => {
    expect(istDateString("2026-10-15T18:29:00.000Z")).toBe("2026-10-15"); // 23:59 IST
    expect(istDateString("2026-10-15T18:30:00.000Z")).toBe("2026-10-16"); // 00:00 IST next day
    expect(istDateString("not a date")).toBe("");
  });

  it("baselinesFrom derives the effective date from the server resolution time", () => {
    expect(baselinesFrom([issue()])).toEqual([
      { meterKey: "water:RAW_FRESH_WATER", newBaseline: 0, previousReading: 15480, afterDate: "2026-10-14", effectiveDate: "2026-10-15", order: 1 },
    ]);
  });

  it("baselinesFrom keeps a meter that had no reading at all (afterDate '')", () => {
    expect(baselinesFrom([issue({ afterDate: "", previousReading: null })])[0]).toMatchObject({ afterDate: "", previousReading: null });
  });

  it("baselinesFrom DROPS malformed or unresolved issues instead of defaulting them", () => {
    const bad: MeterIssue[] = [
      issue({ status: "OPEN" }),
      issue({ afterDate: undefined }),
      issue({ afterDate: "15/10/2026" }),
      issue({ resolvedAt: undefined }),
      issue({ resolvedAt: "garbage" }),
      issue({ newBaseline: undefined }),
      issue({ newBaseline: -1 }),
      issue({ newBaseline: Number.NaN }),
      issue({ seq: 0 }),
      issue({ seq: 1.5 }),
    ];
    expect(baselinesFrom(bad)).toEqual([]);
  });
});

describe("RO 3rd & 4th stage meters follow the unit's registered RO capacity", () => {
  it("separate 3&4 meters are mandatory only where RO Stage III or IV capacity is registered", () => {
    expect(roStage34Required({ roStage3: 0, roStage4: 0 })).toBe(false);
    expect(roStage34Required({})).toBe(false);
    expect(roStage34Required(undefined)).toBe(false);
    expect(roStage34Required({ roStage3: 95 })).toBe(true);
    expect(roStage34Required({ roStage4: 55 })).toBe(true);
  });

  it("only the two 3&4 meters can be optional, and only for a plant without RO III/IV", () => {
    expect(isOptionalWaterMeter("RO_PERMEATE_3_4", {})).toBe(true);
    expect(isOptionalWaterMeter("RO_REJECT_3_4", {})).toBe(true);
    expect(isOptionalWaterMeter("RO_PERMEATE_COMMON", {})).toBe(false);
    expect(isOptionalWaterMeter("RO_REJECT_3_4", { roStage3: 10 })).toBe(false);
  });

  it("an unfiled optional meter adds nothing to the RO grand total", () => {
    const water = { RO_FEED_1_2: { initial: 0, final: 10, total: 10 }, RO_REJECT_1_2: { initial: 0, final: 2, total: 2 } };
    expect(deriveWaterFigures(water).waterTotals.ro).toBe(12);
  });
});

describe("carriedCtRatio — prefill for the CT ratio column", () => {
  const e = (date: string, ct?: Record<string, number>, over: Partial<EtpEntry> = {}) =>
    ({ id: `E-${date}`, industryId: "IND-1", date, entryStatus: "DRAFT", status: "pending", ...(ct ? { energyCtRatio: ct } : {}), ...over }) as EtpEntry;

  it("takes the latest earlier entry, in any status, that recorded one for that meter", () => {
    const es = [e("2026-10-01", { ETP_POWER: 40 }), e("2026-10-03", { ETP_POWER: 50 }), e("2026-10-04"), e("2026-10-09", { ETP_POWER: 99 })];
    expect(carriedCtRatio(es, "IND-1", "2026-10-05", "ETP_POWER")).toBe(50);
  });

  it("is null for a meter never given one, and never crosses units", () => {
    const es = [e("2026-10-01", { ETP_POWER: 40 })];
    expect(carriedCtRatio(es, "IND-1", "2026-10-05", "RO_POWER")).toBeNull();
    expect(carriedCtRatio(es, "IND-2", "2026-10-05", "ETP_POWER")).toBeNull();
  });
});

describe("carriedMeterSource — one carry rule for every meter", () => {
  const e = (date: string, final: number, over: Partial<EtpEntry> = {}) =>
    ({
      id: `E-${date}`, industryId: "IND-1", date, status: "approved", entryStatus: "SUBMITTED",
      water: { M: { initial: 0, final, total: final } }, energy: { M: { initial: 0, final, total: final } }, customMeters: { M: { initial: 0, final, total: final } },
      ...over,
    }) as EtpEntry;

  it("takes the latest earlier reading in any status, for water, energy and custom alike", () => {
    const es = [e("2026-10-01", 10), e("2026-10-02", 20, { entryStatus: "DRAFT", status: "pending" }), e("2026-10-09", 99)];
    for (const kind of ["water", "energy", "custom"] as const) {
      expect(carriedMeterSource(es, "IND-1", "2026-10-05", kind, "M")).toEqual({ value: 20, fromDate: "2026-10-02" });
    }
  });

  it("passes over a blank saved as 0 by an old draft, and over a day with no reading", () => {
    const es = [e("2026-10-01", 150), e("2026-10-02", 0, { entryStatus: "DRAFT", status: "pending" }), e("2026-10-03", 5, { water: {} })];
    expect(carriedMeterSource(es, "IND-1", "2026-10-05", "water", "M")).toEqual({ value: 150, fromDate: "2026-10-01" });
  });

  it("a filed reading of 0 is real - a reset meter's first day, say", () => {
    expect(carriedMeterSource([e("2026-10-01", 0)], "IND-1", "2026-10-02", "water", "M")).toEqual({ value: 0, fromDate: "2026-10-01" });
    expect(isRealReading({ entryStatus: "SUBMITTED" }, { initial: 0, final: 0, total: 0 })).toBe(true);
    expect(isRealReading({ entryStatus: "DRAFT" }, { initial: 10, final: 0, total: -10 })).toBe(false);
    expect(isRealReading({ entryStatus: "DRAFT" }, undefined)).toBe(false);
  });

  it("the latest reading on record passes over the same blank", () => {
    const es = [e("2026-10-01", 150), e("2026-10-02", 0, { entryStatus: "DRAFT", status: "pending" })];
    expect(latestMeterReading(es, "IND-1", "water:M")).toEqual({ value: 150, date: "2026-10-01" });
  });
});

import { describe, expect, it } from "vitest";
import {
  CORE_DATA_EPOCH_OFFSET,
  coreDataToLocalIso,
  formatLocalIso,
  fromCoreData,
  localDayRange,
  toCoreData,
} from "../dates.js";

describe("core data dates", () => {
  it("converts seconds since 2001 both ways", () => {
    expect(CORE_DATA_EPOCH_OFFSET).toBe(978307200);
    expect(toCoreData(new Date("2026-12-31T11:10:00+02:00"))).toBe(820401000);
    expect(fromCoreData(820401000).toISOString()).toBe("2026-12-31T09:10:00.000Z");
  });

  it("formats with the local offset in winter and summer", () => {
    expect(coreDataToLocalIso(820401000)).toBe("2026-12-31T11:10:00+02:00");
    expect(coreDataToLocalIso(803206800)).toBe("2026-06-15T12:00:00+03:00");
    expect(formatLocalIso(new Date("2026-12-31T09:10:00Z"))).toBe("2026-12-31T11:10:00+02:00");
  });

  it("drops fractions of a second stored as REAL", () => {
    expect(coreDataToLocalIso(820401000.734)).toBe("2026-12-31T11:10:00+02:00");
  });

  it("returns undefined for a missing value", () => {
    expect(coreDataToLocalIso(null)).toBeUndefined();
  });
});

describe("localDayRange", () => {
  it("covers the local calendar day of the given instant", () => {
    expect(localDayRange(new Date("2026-12-24T23:30:00+02:00"))).toEqual({ start: 819756000, end: 819842400 });
  });

  it("is 23 hours long on the day summer time starts", () => {
    const r = localDayRange(new Date("2026-03-29T12:00:00+03:00"));
    expect(r.end - r.start).toBe(23 * 3600);
  });

  it("is 25 hours long on the day summer time ends", () => {
    const r = localDayRange(new Date("2026-10-25T12:00:00+02:00"));
    expect(r.end - r.start).toBe(25 * 3600);
  });
});

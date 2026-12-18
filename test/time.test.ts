import { describe, expect, it } from "vitest";
import { fromLocal, iso, isValidTimeZone, localDate, offsetMinutes, seriesStarts, toLocal } from "../src/time";

const NY = "America/New_York";
const Z = (s: string) => Date.parse(s);

describe("time zones", () => {
  it("reads offsets on both sides of US daylight saving", () => {
    expect(offsetMinutes(Z("2027-01-15T12:00:00Z"), NY)).toBe(-300);
    expect(offsetMinutes(Z("2027-07-15T12:00:00Z"), NY)).toBe(-240);
    expect(offsetMinutes(Z("2027-07-15T12:00:00Z"), "Asia/Kolkata")).toBe(330);
  });

  it("round-trips local and UTC", () => {
    const t = Z("2027-05-04T22:00:00Z");
    expect(fromLocal(toLocal(t, NY), NY)).toBe(t);
    expect(fromLocal({ year: 2027, month: 5, day: 4, hour: 18, minute: 0 }, NY)).toBe(t);
  });

  it("moves a skipped spring time forward, past the jump", () => {
    // 2:30 am on 2027-03-14 doesn't exist in New York; 3:30 am EDT is 07:30Z.
    expect(iso(fromLocal({ year: 2027, month: 3, day: 14, hour: 2, minute: 30 }, NY))).toBe("2027-03-14T07:30:00Z");
  });

  it("picks the first of a repeated autumn time", () => {
    // 1:30 am on 2027-11-07 happens twice; the first is EDT (05:30Z).
    expect(iso(fromLocal({ year: 2027, month: 11, day: 7, hour: 1, minute: 30 }, NY))).toBe("2027-11-07T05:30:00Z");
  });

  it("validates zone names", () => {
    expect(isValidTimeZone(NY)).toBe(true);
    expect(isValidTimeZone("Mars/Olympus")).toBe(false);
  });

  it("gives local dates", () => {
    expect(localDate(Z("2027-01-01T03:00:00Z"), NY)).toBe("2026-12-31");
  });
});

describe("seriesStarts", () => {
  it("keeps the clock time across the spring change", () => {
    const starts = seriesStarts(Z("2027-03-02T23:00:00Z"), NY, 1, 3).map(iso);
    expect(starts).toEqual(["2027-03-02T23:00:00Z", "2027-03-09T23:00:00Z", "2027-03-16T22:00:00Z"]);
  });

  it("keeps the clock time across the autumn change, every other week", () => {
    const starts = seriesStarts(Z("2027-10-26T22:00:00Z"), NY, 2, 2).map(iso);
    expect(starts).toEqual(["2027-10-26T22:00:00Z", "2027-11-09T23:00:00Z"]);
  });

  it("handles the southern hemisphere and month and year ends", () => {
    const tz = "Australia/Sydney";
    const starts = seriesStarts(Z("2027-03-23T07:00:00Z"), tz, 1, 3); // 6 pm AEDT
    for (const s of starts) expect(toLocal(s, tz)).toMatchObject({ hour: 18, minute: 0 });
    expect(starts.map((s) => localDate(s, tz))).toEqual(["2027-03-23", "2027-03-30", "2027-04-06"]);
    const ny = seriesStarts(Z("2026-12-22T15:00:00Z"), NY, 2, 3).map((s) => localDate(s, NY));
    expect(ny).toEqual(["2026-12-22", "2027-01-05", "2027-01-19"]);
  });

  it("always lands on the same weekday and time, for a year, in many zones", () => {
    for (const tz of [NY, "Europe/London", "Asia/Kolkata", "America/Phoenix", "Pacific/Auckland", "America/Sao_Paulo"]) {
      const first = fromLocal({ year: 2027, month: 1, day: 5, hour: 7, minute: 15 }, tz);
      const starts = seriesStarts(first, tz, 1, 52);
      const weekday = new Date(first).toLocaleDateString("en-US", { weekday: "long", timeZone: tz });
      for (const s of starts) {
        expect(toLocal(s, tz)).toMatchObject({ hour: 7, minute: 15 });
        expect(new Date(s).toLocaleDateString("en-US", { weekday: "long", timeZone: tz })).toBe(weekday);
      }
    }
  });
});

describe("fromLocal east of UTC", () => {
  it("picks the first of a repeated autumn time in Berlin, and moves a spring gap forward", () => {
    // 2:30 am on 2027-10-31 happens twice in Berlin; the first is CEST (00:30Z).
    expect(iso(fromLocal({ year: 2027, month: 10, day: 31, hour: 2, minute: 30 }, "Europe/Berlin"))).toBe("2027-10-31T00:30:00Z");
    // 2:30 am on 2027-03-28 doesn't exist; 3:30 am CEST is 01:30Z.
    expect(iso(fromLocal({ year: 2027, month: 3, day: 28, hour: 2, minute: 30 }, "Europe/Berlin"))).toBe("2027-03-28T01:30:00Z");
    // Lord Howe Island changes by 30 minutes.
    expect(iso(fromLocal({ year: 2027, month: 4, day: 4, hour: 1, minute: 45 }, "Australia/Lord_Howe"))).toBe("2027-04-03T14:45:00Z");
  });
});

describe("seriesStarts and repeated hours", () => {
  it("keeps the exact first session the client picked, even the second of a repeated hour", () => {
    const second = Date.parse("2027-10-31T01:30:00Z"); // 2:30 CET, the repeat
    expect(seriesStarts(second, "Europe/Berlin", 1, 2).map(iso)).toEqual(["2027-10-31T01:30:00Z", "2027-11-07T01:30:00Z"]);
    const ny = Date.parse("2027-11-07T06:30:00Z"); // 1:30 EST, the repeat
    expect(seriesStarts(ny, NY, 1, 1).map(iso)).toEqual(["2027-11-07T06:30:00Z"]);
  });
});

describe("seriesStarts across a later repeated hour", () => {
  it("uses the first 2:30 when the series starts in winter", () => {
    const berlin = seriesStarts(Date.parse("2027-03-21T01:30:00Z"), "Europe/Berlin", 2, 17);
    expect(iso(berlin[16]!)).toBe("2027-10-31T00:30:00Z");
    const ny = seriesStarts(Date.parse("2027-02-28T06:30:00Z"), NY, 2, 19);
    expect(iso(ny[18]!)).toBe("2027-11-07T05:30:00Z");
  });
});

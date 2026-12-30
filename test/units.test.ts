import { describe, expect, it } from "vitest";
import { availabilityWindows, classify, validateChoice, WINDOW_MS, type Slot } from "../src/plan";
import { decrypt, encrypt, pkcePair, sha256, sign, unsign } from "../src/crypto";
import { bookingTemplate, eligibility, locationChoices, normalizePhone } from "../src/eventtypes";
import { escape, h, jsonForScript, raw } from "../src/html";
import { CalendlyError, type EventType } from "../src/calendly";
import { eventType, KEY, SECRET } from "./support";

const DAY = 86400000;
const NOW = Date.parse("2027-01-04T12:00:00Z");
const NY = "America/New_York";

describe("availabilityWindows", () => {
  it("covers every start, stays under 31 days, and never asks about the past", () => {
    const starts = Array.from({ length: 26 }, (_, i) => NOW + DAY + i * 14 * DAY);
    const w = availabilityWindows(starts, NOW);
    expect(w.length).toBeGreaterThan(1);
    for (const [a, b] of w) {
      expect(b - a).toBeLessThanOrEqual(WINDOW_MS);
      expect(b - a).toBeLessThanOrEqual(31 * DAY);
      expect(a).toBeGreaterThan(NOW);
    }
    for (const s of starts) expect(w.some(([a, b]) => s >= a && s <= b)).toBe(true);
  });

  it("returns nothing for no starts", () => {
    expect(availabilityWindows([], NOW)).toEqual([]);
  });
});

describe("classify", () => {
  const t1 = Date.parse("2027-01-05T23:00:00Z"); // Tue 6 pm EST
  const t2 = t1 + 7 * DAY;
  const t3 = t2 + 7 * DAY;
  const alt = t2 + 3600_000; // 7 pm the same Tuesday
  const altOtherDay = t2 + DAY;
  const slots: Slot[] = [
    { startMs: t1, available: true, reasons: [] },
    { startMs: t2, available: false, reasons: ["CALENDAR"] },
    { startMs: alt, available: true, reasons: [] },
    { startMs: alt - 7200_000, available: true, reasons: [] },
    { startMs: altOtherDay, available: true, reasons: [] },
  ];

  it("marks open, busy and missing dates, and offers same-day alternatives nearest first", () => {
    const occ = classify([t1, t2, t3], slots, NY, NOW);
    expect(occ.map((o) => o.status)).toEqual(["available", "conflict", "not_offered"]);
    expect(occ[1]!.reasons).toEqual(["already busy on the calendar"]);
    expect(occ[1]!.alternatives).toEqual([alt, alt - 7200_000]);
    expect(occ[1]!.alternatives).not.toContain(altOtherDay);
    expect(occ[2]!.alternatives).toEqual([]);
    expect(occ[0]!.alternatives).toEqual([]);
  });

  it("marks past times", () => {
    expect(classify([NOW - 1000], slots, NY, NOW)[0]!.status).toBe("past");
  });

  // The guide says dates past the event type's date range show as not open.
  it("explains a date outside the event type's date range in plain words", () => {
    const occ = classify([t3], [{ startMs: t3, available: false, reasons: ["RANGE"] }], NY, NOW);
    expect(occ[0]!.status).toBe("conflict");
    expect(occ[0]!.reasons).toEqual(["outside the dates that can be booked"]);
    expect(occ[0]!.alternatives).toEqual([]);
  });
});

describe("validateChoice", () => {
  const open: Slot[] = [{ startMs: NOW + DAY, available: true, reasons: [] }, { startMs: NOW + 2 * DAY, available: false, reasons: [] }];
  it("accepts open future times only, once each", () => {
    expect(validateChoice([NOW + DAY], open, NOW)).toBeNull();
    expect(validateChoice([], open, NOW)).toMatch(/at least one/);
    expect(validateChoice([NOW + DAY, NOW + DAY], open, NOW)).toMatch(/twice/);
    expect(validateChoice([NOW + 2 * DAY], open, NOW)).toMatch(/no longer open/);
    expect(validateChoice([NOW - DAY], open, NOW)).toMatch(/past/);
  });
});

describe("crypto", () => {
  it("encrypts and refuses tampered data", async () => {
    const sealed = await encrypt(KEY, "secret-token");
    expect(sealed).not.toContain("secret-token");
    expect(await decrypt(KEY, sealed)).toBe("secret-token");
    const [iv, ct] = sealed.split(".");
    const flipped = `${iv}.${ct!.slice(0, -2)}${ct!.slice(-2) === "AA" ? "AB" : "AA"}`;
    await expect(decrypt(KEY, flipped)).rejects.toThrow();
    await expect(encrypt(Buffer.alloc(16).toString("base64"), "x")).rejects.toThrow(/32 bytes/);
  });

  it("signs cookies, and rejects expired or altered ones", async () => {
    const token = await sign(SECRET, "owner-1", 60, NOW);
    expect(await unsign(SECRET, token, NOW + 1000)).toBe("owner-1");
    expect(await unsign(SECRET, token, NOW + 61_000)).toBeNull();
    expect(await unsign(SECRET, token.replace(/^./, (c) => (c === "a" ? "b" : "a")), NOW)).toBeNull();
    expect(await unsign(Buffer.alloc(32, 1).toString("base64"), token, NOW)).toBeNull();
    expect(await unsign(SECRET, "garbage", NOW)).toBeNull();
    expect(await unsign(SECRET, undefined, NOW)).toBeNull();
  });

  it("makes PKCE challenges per RFC 7636", async () => {
    expect(await sha256("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk")).toBe("E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    const p = await pkcePair();
    expect(p.verifier.length).toBeGreaterThanOrEqual(43);
    expect(await sha256(p.verifier)).toBe(p.challenge);
  });
});

describe("eligibility", () => {
  const et = (o: Partial<EventType>) => eventType("X", o as never) as unknown as EventType;
  it("accepts a plain one-on-one event type", () => {
    expect(eligibility(et({}))).toBeNull();
    expect(eligibility(et({ locations: null }))).toBeNull();
    expect(eligibility(et({ locations: [{ kind: "zoom_conference" }, { kind: "outbound_call" }] }))).toBeNull();
  });
  it("explains why others can't take a series", () => {
    expect(eligibility(et({ active: false }))).toMatch(/turned off/);
    expect(eligibility(et({ is_paid: true }))).toMatch(/payment/);
    expect(eligibility(et({ kind: "group" }))).toMatch(/one-on-one/);
    expect(eligibility(et({ pooling_type: "round_robin" }))).toMatch(/one-on-one/);
    expect(eligibility(et({ booking_method: "poll" }))).toMatch(/poll/);
    expect(eligibility(et({ type: "AdhocEventType" }))).toMatch(/One-off/);
    expect(eligibility(et({ locations: [{ kind: "ask_invitee" }] }))).toMatch(/location/);
    expect(
      eligibility(
        et({ custom_questions: [{ name: "Pick", type: "unknown", position: 0, enabled: true, required: true, answer_choices: [], include_other: false }] }),
      ),
    ).toMatch(/question/);
  });
});

describe("bookingTemplate", () => {
  const base = { name: "Ana", email: "ana@example.com", timezone: NY, locationIndex: null, locationInput: null, answers: {} };
  const et = (o: object) => eventType("X", o as never) as unknown as EventType;

  it("fills a single in-person location automatically", () => {
    const r = bookingTemplate(et({}), base);
    expect(r).toMatchObject({ template: { location: { kind: "physical", location: "Main St Gym" }, invitee: { name: "Ana" } } });
  });

  it("requires a choice and a phone number when the host calls", () => {
    const two = et({ locations: [{ kind: "zoom_conference" }, { kind: "outbound_call" }] });
    expect(bookingTemplate(two, base)).toMatchObject({ error: /where to meet/ });
    expect(bookingTemplate(two, { ...base, locationIndex: 1, locationInput: "abc" })).toMatchObject({ error: /phone/ });
    expect(bookingTemplate(two, { ...base, locationIndex: 1, locationInput: "+1 609 555 0100" })).toMatchObject({
      template: { location: { kind: "outbound_call", location: "+1 609 555 0100" } },
    });
    expect(bookingTemplate(two, { ...base, locationIndex: 0 })).toMatchObject({ template: { location: { kind: "zoom_conference" } } });
    expect(bookingTemplate(two, { ...base, locationIndex: 5 })).toMatchObject({ error: /where to meet/ });
    expect(locationChoices(two).map((l) => l.ask)).toEqual([null, "Your phone number"]);
  });

  it("checks name, email and required answers", () => {
    const q = et({
      custom_questions: [
        { name: "Goal", type: "string", position: 0, enabled: true, required: true, answer_choices: [], include_other: false },
        { name: "Level", type: "single_select", position: 1, enabled: true, required: false, answer_choices: ["New", "Regular"], include_other: false },
      ],
    });
    expect(bookingTemplate(q, { ...base, name: " " })).toMatchObject({ error: /name/ });
    expect(bookingTemplate(q, { ...base, email: "nope" })).toMatchObject({ error: /email/ });
    expect(bookingTemplate(q, base)).toMatchObject({ error: /Goal/ });
    expect(bookingTemplate(q, { ...base, answers: { "0": "Strength", "1": "Expert" } })).toMatchObject({ error: /Level/ });
    expect(bookingTemplate(q, { ...base, answers: { "0": "Strength", "1": "New" } })).toMatchObject({
      template: { questions_and_answers: [{ question: "Goal", answer: "Strength", position: 0 }, { question: "Level", answer: "New", position: 1 }] },
    });
  });
});

describe("normalizePhone", () => {
  it("turns numbers with a country code into E.164", () => {
    expect(normalizePhone("+1 (415) 555-1234")).toBe("+14155551234");
    expect(normalizePhone(" +14155551234 ")).toBe("+14155551234");
    expect(normalizePhone("+1.415.555.1234")).toBe("+14155551234");
    expect(normalizePhone("+44 (0)20 7946 0958")).toBe("+442079460958");
    expect(normalizePhone("+49 30 901820")).toBe("+4930901820");
    expect(normalizePhone("+61 412 345 678")).toBe("+61412345678");
  });

  it("refuses anything else, rather than guessing", () => {
    for (const bad of [
      "",
      "4155551234", // no country code
      "0044 20 7946 0958", // international prefix instead of +
      "+1 415 555 123", // +1 numbers have 10 digits after the 1
      "+1 415 555 12345",
      "+0 123 456 789", // country codes don't start with 0
      "+44 1234", // too short
      "+12345678901234567", // over 15 digits
      "+1 415 555 1234 ext 2",
      "call me",
      "+1 415 555 1234; DROP TABLE series",
      "++14155551234",
      `+1 ${"5".repeat(40)}`,
    ]) {
      expect(normalizePhone(bad), bad).toBeNull();
    }
  });
});

describe("bookingTemplate text reminders", () => {
  const base = { name: "Ana", email: "ana@example.com", timezone: NY, locationIndex: null, locationInput: null, answers: {} };
  const et = eventType("X") as unknown as EventType;

  it("leaves text_reminder_number out unless the client gives one", () => {
    for (const d of [base, { ...base, textReminderNumber: null }, { ...base, textReminderNumber: "   " }]) {
      const r = bookingTemplate(et, d);
      if (!("template" in r)) throw new Error("expected a template");
      expect(r.template.invitee).not.toHaveProperty("text_reminder_number");
    }
  });

  it("adds the number in E.164 form", () => {
    expect(bookingTemplate(et, { ...base, textReminderNumber: "+1 (609) 555-0100" })).toMatchObject({
      template: { invitee: { name: "Ana", email: "ana@example.com", timezone: NY, text_reminder_number: "+16095550100" } },
    });
  });

  it("refuses a number it can't read, with a clear message", () => {
    expect(bookingTemplate(et, { ...base, textReminderNumber: "609 555 0100" })).toEqual({
      error: "Enter the number for text reminders with its country code, like +1 415 555 1234, or leave it blank.",
    });
  });
});

describe("html", () => {
  it("escapes everything but raw()", () => {
    expect(escape(`<a href="x">'&`)).toBe("&lt;a href=&quot;x&quot;&gt;&#39;&amp;");
    expect(h`<p>${"<script>"}</p>${raw("<b>ok</b>")}${["<i>", h`<em>${"&"}</em>`]}`.html).toBe(
      "<p>&lt;script&gt;</p><b>ok</b>&lt;i&gt;<em>&amp;</em>",
    );
    expect(jsonForScript({ a: "</script><b>" }).html).not.toContain("</script>");
  });
});

describe("CalendlyError", () => {
  it("summarizes bodies and gives plain messages", () => {
    const e = new CalendlyError(400, { title: "Invalid Argument", details: [{ parameter: "start_time", message: "is not available" }] }, null);
    expect(e.message).toContain("start_time: is not available");
    expect(e.userMessage).toBe("is not available");
    expect(new CalendlyError(429, {}, 60).userMessage).toMatch(/keep trying/);
  });
});

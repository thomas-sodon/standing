// Planning a series: which dates are free, which clash, and what to offer instead.

import { localDate } from "./time";

export interface Slot {
  startMs: number;
  available: boolean;
  reasons: string[];
}

export type OccurrenceStatus = "available" | "conflict" | "not_offered" | "past";

export interface Occurrence {
  index: number;
  startMs: number;
  status: OccurrenceStatus;
  reasons: string[];
  /** Other open times on the same day (owner's zone), nearest first. */
  alternatives: number[];
}

const DAY = 24 * 60 * 60 * 1000;
/** Calendly allows at most 31 days per availability request; stay a little under. */
export const WINDOW_MS = 30 * DAY;

/**
 * Time ranges to ask Calendly about, covering the whole day around every start,
 * never in the past, each within the 31-day limit.
 */
export function availabilityWindows(starts: number[], nowMs: number): Array<[number, number]> {
  if (starts.length === 0) return [];
  const sorted = [...starts].sort((a, b) => a - b);
  const earliest = Math.max(sorted[0]! - DAY, nowMs + 60_000);
  const latest = sorted[sorted.length - 1]! + DAY;
  const out: Array<[number, number]> = [];
  let from = earliest;
  while (from < latest) {
    const to = Math.min(from + WINDOW_MS, latest);
    // Skip windows with no start anywhere near them (long gaps in sparse series).
    if (sorted.some((s) => s >= from - DAY && s <= to + DAY)) out.push([from, to]);
    from = to;
  }
  return out;
}

/** Explain Calendly's reason codes in plain words. */
export function describeReason(code: string): string {
  switch (code) {
    case "CALENDAR":
      return "already busy on the calendar";
    case "DAYMAX":
      return "the day is already full";
    case "HOLIDAY":
      return "a holiday or day off";
    case "RANGE":
      // Outside the event type's date range (how far ahead invitees can book).
      return "outside the dates that can be booked";
    case "HELD":
      return "another client is already booking this time";
    default:
      return code.toLowerCase().replace(/_/g, " ");
  }
}

export function classify(
  starts: number[],
  slots: Slot[],
  timeZone: string,
  nowMs: number,
  maxAlternatives = 3,
): Occurrence[] {
  const byStart = new Map<number, Slot>();
  for (const s of slots) byStart.set(s.startMs, s);
  const openByDay = new Map<string, number[]>();
  for (const s of slots) {
    if (!s.available) continue;
    const key = localDate(s.startMs, timeZone);
    const list = openByDay.get(key) ?? [];
    list.push(s.startMs);
    openByDay.set(key, list);
  }
  const taken = new Set<number>();
  return starts.map((startMs, index) => {
    let status: OccurrenceStatus;
    let reasons: string[] = [];
    if (startMs <= nowMs) {
      status = "past";
    } else {
      const slot = byStart.get(startMs);
      if (slot?.available) {
        status = "available";
      } else if (slot) {
        status = "conflict";
        reasons = slot.reasons.map(describeReason);
      } else {
        status = "not_offered";
        reasons = ["outside the hours offered, or too far ahead to book"];
      }
    }
    if (status === "available") taken.add(startMs);
    const alternatives =
      status === "available"
        ? []
        : (openByDay.get(localDate(startMs, timeZone)) ?? [])
            .filter((t) => t > nowMs && !taken.has(t))
            .sort((a, b) => Math.abs(a - startMs) - Math.abs(b - startMs))
            .slice(0, maxAlternatives);
    return { index, startMs, status, reasons, alternatives };
  });
}

/** Mark open slots that overlap a session another client has queued as taken. */
export function markHeld(slots: Slot[], held: Array<{ startMs: number; endMs: number }>, durationMs: number): Slot[] {
  if (held.length === 0) return slots;
  return slots.map((s) =>
    s.available && held.some((h) => h.startMs < s.startMs + durationMs && s.startMs < h.endMs)
      ? { ...s, available: false, reasons: ["HELD"] }
      : s,
  );
}

/** The client's final choice must be open times, in the future, with no repeats. */
export function validateChoice(chosen: number[], slots: Slot[], nowMs: number): string | null {
  if (chosen.length === 0) return "Choose at least one session.";
  const open = new Set(slots.filter((s) => s.available).map((s) => s.startMs));
  const seen = new Set<number>();
  for (const t of chosen) {
    if (seen.has(t)) return "The same time was chosen twice.";
    seen.add(t);
    if (t <= nowMs) return "One of the times is in the past.";
    if (!open.has(t)) return "One of the times is no longer open. Check the dates again.";
  }
  return null;
}

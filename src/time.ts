// Time-zone math with no libraries: Intl gives the offset of any IANA zone.

export interface LocalParts {
  year: number;
  month: number; // 1-12
  day: number;
  hour: number;
  minute: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatters.set(timeZone, f);
  }
  return f;
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    formatter(timeZone);
    return true;
  } catch {
    return false;
  }
}

/** Wall-clock parts of an instant in a zone. */
export function toLocal(utcMs: number, timeZone: string): LocalParts {
  const parts: Record<string, number> = {};
  for (const p of formatter(timeZone).formatToParts(new Date(utcMs))) {
    if (p.type !== "literal") parts[p.type] = Number(p.value);
  }
  return {
    year: parts.year!,
    month: parts.month!,
    day: parts.day!,
    hour: parts.hour! % 24,
    minute: parts.minute!,
  };
}

/** Minutes the zone is ahead of UTC at an instant. */
export function offsetMinutes(utcMs: number, timeZone: string): number {
  const l = toLocal(utcMs, timeZone);
  const asUtc = Date.UTC(l.year, l.month - 1, l.day, l.hour, l.minute);
  return Math.round((asUtc - Math.floor(utcMs / 60000) * 60000) / 60000);
}

/**
 * The instant at which the zone's clock shows these parts. A time skipped by a
 * daylight-saving jump moves forward by the size of the jump, like most calendars.
 */
export function fromLocal(local: LocalParts, timeZone: string): number {
  const guess = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute);
  const a = guess - offsetMinutes(guess, timeZone) * 60000;
  const b = guess - offsetMinutes(a, timeZone) * 60000;
  const matches = [a, b].filter((t) => {
    const l = toLocal(t, timeZone);
    return l.year === local.year && l.month === local.month && l.day === local.day && l.hour === local.hour && l.minute === local.minute;
  });
  // A clock time that happens twice (autumn) means the first one; one that never
  // happens (spring gap) moves forward past the jump.
  if (matches.length > 0) return Math.min(...matches);
  return Math.max(a, b);
}

/** Same day of the week and clock time, every `intervalWeeks` weeks, `count` times. */
export function seriesStarts(
  firstUtcMs: number,
  timeZone: string,
  intervalWeeks: number,
  count: number,
): number[] {
  const first = toLocal(firstUtcMs, timeZone);
  const out: number[] = [];
  for (let k = 0; k < count; k++) {
    const day = new Date(Date.UTC(first.year, first.month - 1, first.day + 7 * intervalWeeks * k));
    out.push(
      fromLocal(
        {
          year: day.getUTCFullYear(),
          month: day.getUTCMonth() + 1,
          day: day.getUTCDate(),
          hour: first.hour,
          minute: first.minute,
        },
        timeZone,
      ),
    );
  }
  return out;
}

/** YYYY-MM-DD of an instant in a zone. */
export function localDate(utcMs: number, timeZone: string): string {
  const l = toLocal(utcMs, timeZone);
  return `${l.year}-${String(l.month).padStart(2, "0")}-${String(l.day).padStart(2, "0")}`;
}

/** Calendly wants UTC ISO strings ending in Z. */
export function iso(utcMs: number): string {
  return new Date(utcMs).toISOString().replace(".000Z", "Z");
}

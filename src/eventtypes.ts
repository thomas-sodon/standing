// Which Calendly event types Standing can book, and how to fill in a booking for them.

import type { CustomQuestion, EventType, InviteeRequest, LocationConfig } from "./calendly";

/** Location kinds the booking API accepts, and whether the client must type something. */
const LOCATION_KINDS: Record<string, { label: string; ask?: string }> = {
  physical: { label: "In person" },
  zoom_conference: { label: "Zoom" },
  google_conference: { label: "Google Meet" },
  microsoft_teams_conference: { label: "Microsoft Teams" },
  gotomeeting_conference: { label: "GoTo Meeting" },
  inbound_call: { label: "Phone call (you call the host)" },
  outbound_call: { label: "Phone call (the host calls you)", ask: "Your phone number" },
};

const QUESTION_TYPES = new Set(["string", "text", "phone_number", "single_select", "multi_select"]);

export function eligibility(et: EventType): string | null {
  if (!et.active) return "This event type is turned off in Calendly.";
  if (et.type !== "StandardEventType") return "One-off meetings can't repeat.";
  if (et.kind !== "solo" || et.pooling_type) return "Only one-on-one event types are supported so far.";
  if (et.booking_method !== "instant") return "Meeting polls can't be booked as a series.";
  if (et.is_paid) return "Paid event types aren't supported: Calendly's booking API can't take payment.";
  const locations = et.locations ?? [];
  if (locations.some((l) => !l.kind || !LOCATION_KINDS[l.kind])) {
    return "This event type uses a location kind Standing doesn't support yet.";
  }
  if (et.custom_questions.some((q) => q.enabled && q.required && !QUESTION_TYPES.has(q.type))) {
    return "This event type has a required question type Standing doesn't support yet.";
  }
  return null;
}

export interface LocationChoice {
  index: number;
  label: string;
  detail: string | null;
  ask: string | null;
}

export function locationChoices(et: EventType): LocationChoice[] {
  return (et.locations ?? []).map((l, index) => {
    const meta = LOCATION_KINDS[l.kind ?? ""]!;
    return {
      index,
      label: meta.label,
      detail: l.kind === "physical" ? l.location ?? null : null,
      ask: meta.ask ?? null,
    };
  });
}

export function enabledQuestions(et: EventType): CustomQuestion[] {
  return et.custom_questions.filter((q) => q.enabled && QUESTION_TYPES.has(q.type)).sort((a, b) => a.position - b.position);
}

export interface ClientDetails {
  name: string;
  email: string;
  timezone: string;
  locationIndex: number | null;
  locationInput: string | null;
  /** Keyed by question position. */
  answers: Record<string, string>;
  /** Optional number for Calendly's text reminders, as the client typed it. */
  textReminderNumber?: string | null;
}

/**
 * A phone number in E.164 form (+14155551234), which is how Calendly's booking API
 * documents text_reminder_number, or null if it isn't one. The country code is required:
 * guessing it would text the wrong person. Spaces, dots, dashes, brackets and a "(0)"
 * trunk prefix are dropped.
 */
export function normalizePhone(input: string): string | null {
  const s = input.trim().replace(/\(0\)/g, "");
  if (s.length > 32 || !/^\+[0-9 ().-]+$/.test(s)) return null;
  const digits = s.slice(1).replace(/[ ().-]/g, "");
  // E.164: up to 15 digits, no leading 0. Numbers under +1 (US, Canada, Caribbean) have exactly 11.
  if (!/^[1-9][0-9]{6,14}$/.test(digits)) return null;
  if (digits.startsWith("1") && digits.length !== 11) return null;
  return `+${digits}`;
}

/** Check the client's form and build the part of the booking request that repeats for every session. */
export function bookingTemplate(
  et: EventType,
  d: ClientDetails,
): { error: string } | { template: Omit<InviteeRequest, "start_time"> } {
  const name = d.name.trim();
  const email = d.email.trim();
  if (!name || name.length > 200) return { error: "Enter your name." };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return { error: "Enter a valid email address." };

  const template: Omit<InviteeRequest, "start_time"> = {
    event_type: et.uri,
    invitee: { name, email, timezone: d.timezone },
  };

  const sms = (d.textReminderNumber ?? "").trim();
  if (sms) {
    const number = normalizePhone(sms);
    if (!number) {
      return { error: "Enter the number for text reminders with its country code, like +1 415 555 1234, or leave it blank." };
    }
    template.invitee.text_reminder_number = number;
  }

  const locations = et.locations ?? [];
  if (locations.length > 0) {
    const i = locations.length === 1 ? 0 : d.locationIndex;
    const loc: LocationConfig | undefined = i === null ? undefined : locations[i];
    if (!loc?.kind) return { error: "Choose where to meet." };
    const meta = LOCATION_KINDS[loc.kind]!;
    if (meta.ask) {
      const input = (d.locationInput ?? "").trim();
      if (!/^\+?[0-9 ()-]{7,20}$/.test(input)) return { error: "Enter a phone number, with the country code." };
      template.location = { kind: loc.kind, location: input };
    } else if (loc.kind === "physical") {
      template.location = { kind: loc.kind, location: loc.location ?? "" };
    } else if (loc.kind === "inbound_call") {
      template.location = { kind: loc.kind, location: loc.phone_number ?? loc.location ?? "" };
    } else {
      template.location = { kind: loc.kind };
    }
  }

  const qa: Array<{ question: string; answer: string; position: number }> = [];
  for (const q of enabledQuestions(et)) {
    const answer = (d.answers[String(q.position)] ?? "").trim();
    if (q.required && !answer) return { error: `Answer: ${q.name}` };
    if (answer.length > 2000) return { error: `Shorten your answer to: ${q.name}` };
    if (q.type === "single_select" && answer && !q.include_other && !q.answer_choices.includes(answer)) {
      return { error: `Choose an answer for: ${q.name}` };
    }
    if (answer) qa.push({ question: q.name, answer, position: q.position });
  }
  if (qa.length > 0) template.questions_and_answers = qa;
  return { template };
}

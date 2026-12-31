/**
 * The help ledger: who took whose patients. Fixed rules, no AI and no money.
 *
 *   +1   for an organisation that took a patient, once the patient said yes
 *   -1   for the organisation that could not see this patient
 *
 * Whoever is above zero has helped more than it was helped. When its own machine fails, the other
 * scan centres open times for it that they keep back for helpers. Whoever is at zero or below
 * loses nothing: every normal free time stays open to everyone.
 *
 * Passing a patient on takes the point away again, so nobody earns by saying yes and then no.
 * An entry has two organisations and a time, and never a patient.
 */
import { DAY } from "./matching.js";

export const HELP_DAYS = 90; // Older help counts no more.
export const MOST_PLACES = 5; // The most extra places at one centre, so one helper never takes them all.

const counts = (entry, now) => !entry.over && entry.at > now - HELP_DAYS * DAY && entry.at <= now;

/** What one organisation gave and got. "places" are the extra ones it has at each centre right now. */
export function balance(entries, id, now) {
  const valid = entries.filter((entry) => counts(entry, now));
  const gave = valid.filter((entry) => entry.by.id === id).length;
  const got = valid.filter((entry) => entry.of.id === id).length;
  return { gave, got, points: gave - got, places: Math.min(MOST_PLACES, Math.max(0, gave - got)) };
}

/** Everybody in the ledger, the biggest helper first: [{ id, name, gave, got, points, places }]. */
export function standings(entries, now) {
  const names = new Map(entries.filter((entry) => counts(entry, now)).flatMap(({ by, of }) => [[by.id, by.name], [of.id, of.name]]));
  return [...names].map(([id, name]) => ({ id, name, ...balance(entries, id, now) })).sort((a, b) => b.points - a.points || a.name.localeCompare(b.name));
}

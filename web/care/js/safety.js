/**
 * Two checks on text before it leaves this page. They are plain rules, not a model, so no
 * AI answer can switch them off. They catch common words only and are not a medical check.
 */
const EMERGENCY = new RegExp([
  "chest pain", "heart attack", "stroke", "can(?:'|’)?t breathe", "cannot breathe", "not breathing",
  "trouble breathing", "difficulty breathing", "unconscious", "passed out", "won(?:'|’)?t wake",
  "(?:heavy|severe|lots? of) bleeding", "bleeding (?:heavily|badly|a lot)", "seizure", "overdos",
  "poison(?:ed|ing)", "suicid", "kill (?:myself|himself|herself)", "choking", "emergency", "ambulance", "dying",
  "सीने में दर्द", "सांस नहीं", "साँस नहीं", "बेहोश", "दौरा", "खून बह", "आपातकाल", "एम्बुलेंस",
  "छातीत दुख", "श्वास घेता", "श्वास घेत", "बेशुद्ध", "रक्तस्राव", "झटके", "आणीबाणी", "रुग्णवाहिका",
].join("|"), "iu");

/** True when a message sounds like an emergency. The page then shows 112 and sends nothing. */
export const soundsLikeEmergency = (text) => EMERGENCY.test(text);

/** True when a message holds a long number, such as an ID, phone or card number. */
export const holdsLongNumber = (text) => /\d(?:[\s-]?\d){8,}/.test(text);

/**
 * Finds a private word in a request to another site: who the patient is, where she is, her
 * demo code or her doctor. Returns what it is, or null.
 */
export function privateDetail(text, page) {
  const { patient, doctor, registration } = page.data.instruction;
  const words = [
    [patient, "the patient's name"],
    [doctor.split(" ").at(-1), "the doctor's name"],
    [registration, "the doctor's registration"],
    [page.demoCode, "the demo code"],
    ...page.data.areas.map((area) => [area.name.split(" ")[0], "where the patient is"]),
  ];
  // The Book tab: the chosen patient, their phone, and the PIN code they start from.
  const { patient: chosen, place } = page.care ?? {};
  for (const word of (chosen?.name ?? "").split(" ")) if (word.length > 2) words.push([word, "the patient's name"]);
  if (chosen?.phone) words.push([chosen.phone, "a phone number"]);
  if (place?.source === "pin") words.push([place.label.slice(-6), "where the patient is"]);
  const lower = text.toLowerCase();
  return words.find(([word]) => lower.includes(word.toLowerCase()))?.[1] ?? null;
}

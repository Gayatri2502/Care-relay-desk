/**
 * Two checks on text before it leaves this page. They are plain rules, not a model, so no
 * AI answer can switch them off. They catch common words only and are not a medical check.
 */
const EMERGENCY = new RegExp([
  "chest pain", "heart attack", "stroke", "can(?:'|’)?t breathe", "cannot breathe", "not breathing",
  "trouble breathing", "difficulty breathing", "unconscious", "passed out", "won(?:'|’)?t wake",
  "(?:heavy|severe|lots? of) bleeding", "bleeding (?:heavily|badly|a lot)", "seizure", "overdos",
  "poison(?:ed|ing)", "suicid", "kill (?:myself|himself|herself)", "choking", "emergency", "ambulance", "dying",
  // Signs of a stroke, which people describe and seldom name.
  "(?:face|mouth|smile)\\b.{0,30}\\b(?:droop|hang(?:s|ing)|numb|crooked)", "slurr(?:ed|ing)", "(?:words|speech)\\b.{0,25}\\b(?:no sense|not clear|unclear)",
  "can(?:'|’)?t (?:speak|move (?:his|her|my|one|an?) (?:\\w+ )?(?:arm|leg|side))",
  "सीने में दर्द", "सांस नहीं", "साँस नहीं", "बेहोश", "दौरा", "खून बह", "आपातकाल", "एम्बुलेंस",
  "छातीत दुख", "श्वास घेता", "श्वास घेत", "बेशुद्ध", "रक्तस्राव", "झटके", "आणीबाणी", "रुग्णवाहिका",
].join("|"), "iu");

/** True when a message sounds like an emergency. The page then shows 112 and sends nothing. */
export const soundsLikeEmergency = (text) => EMERGENCY.test(text);

/** True when a message holds a long number, such as an ID, phone or card number. */
export const holdsLongNumber = (text) => /\d(?:[\s-]?\d){8,}/.test(text);

/** Words in the name of a place that say nothing about it. */
const COMMON = /^(place|map|your|live|location|demo|road|town|village|colony|canal|middle|near|from|the|north|south|east|west)$/i;

/**
 * Finds a private word in a request to another site: who the patient is, where she is, her
 * demo code or her doctor. Returns what it is, or null.
 */
export function privateDetail(text, page) {
  const { doctor, registration } = page.data.instruction;
  const { patient, place, roads, care } = page;
  const places = [
    ...(roads?.places ?? []).map(({ name }) => name),
    ...[place?.name, care?.place.label, care?.patient?.at?.name].flatMap((name) => (name ?? "").split(/[^\p{L}\p{N}]+/u)),
  ];
  const words = [
    ...(patient?.name ?? "").split(" ").map((word) => [word, "the patient's name"]),
    [patient?.phone?.replace(/[^\d]+/g, " ").trim(), "a phone number"],
    [doctor.split(" ").at(-1), "the doctor's name"],
    [registration, "the doctor's registration"],
    [page.demoCode, "the demo code"],
    [/(?<![\w-])[1-9]\d{2} ?\d{3}(?![\w-])/.exec(text)?.[0], "a PIN code"],
    ...places.filter((word) => word.length > 2 && !COMMON.test(word)).map((word) => [word, "where the patient is"]),
  ];
  // Whole words only: a village called Mol is not in "small".
  const found = ` ${text.toLowerCase().replace(/[^\p{L}\p{N}\p{M}-]+/gu, " ")} `;
  return words.find(([word]) => word && found.includes(` ${word.toLowerCase()} `))?.[1] ?? null;
}

/**
 * Somebody who gets worse hears about 112, and gets no offer for a visit later. The page
 * opens its 112 panel and says so in the chat, with no AI model.
 */
export const soundsWorse = (text) => /\b(?:much|a lot|far|getting|got|gets|feel|feels|feeling|become|becoming) worse\b|\b(?:very|so|too|extremely) weak\b|\bunbearable\b/i.test(text ?? "");

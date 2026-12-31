// Three invented scan centres. Each one is its own organisation, with its own website, its own
// rules and its own bookings. One published copy of web/scans/ is one centre: SCAN_CENTRE on that
// server names it. No other site reads this file: they ask the centre's own address.
//
// "group" is what the centre can do for a hospital that moves many patients at once: a lower fee,
// more places, and a share of the times that it holds back and never lists. Only its own agent
// tells about these, on request.
//
// "forHelpers" is the share of the other taken times that the centre keeps for organisations that
// took other organisations' patients (the help ledger, web/care/js/network/help.js).
export const CENTRES = {
  pine: { colour: "#2f6b1f", name: "Tall Pine Scans", area: "North of Satara", lat: 17.7255, lon: 74.0121, opens: "08:00", closes: "20:00", slotMin: 20, noticeMin: 45, fee: 3200, contrast: false, stepFree: true, keepMin: 90, most: 5, busy: 0.45, group: { from: 3, fee: 2900, most: 8, held: 0.5 }, forHelpers: 0.6 },
  kettle: { colour: "#8a3f0b", name: "Copper Kettle Imaging", area: "Koregaon road", lat: 17.6962, lon: 74.0874, opens: "09:00", closes: "18:00", slotMin: 30, noticeMin: 60, fee: 2800, contrast: true, stepFree: false, keepMin: 60, most: 4, busy: 0.4, group: { from: 2, fee: 2500, most: 7, held: 0.6 }, forHelpers: 0.6 },
  harbour: { colour: "#1c5a8c", name: "Second Harbour Scan Centre", area: "South-west of Satara", lat: 17.6514, lon: 73.9702, opens: "10:00", closes: "22:00", slotMin: 20, noticeMin: 30, fee: 3500, contrast: true, stepFree: true, keepMin: 120, most: 6, busy: 0.5, group: { from: 4, fee: 3300, most: 9, held: 0.5 }, forHelpers: 0.6 },
};

/* ---- The join kit: a centre that is not in this file (kit/README.md) ---- */
const between = (low, high) => (value) => Number.isFinite(value) && value >= low && value <= high;
const clock = (value) => /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
const yesNo = (value) => typeof value === "boolean";
const luminance = (colour) => [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
/** What each setting must be, in words that its owner can act on. */
const RULES = {
  id: [(value) => /^[a-z][a-z0-9]{1,19}$/.test(value) && !Object.hasOwn(CENTRES, value), "2 to 20 small letters and digits, starting with a letter, and not one of ours"],
  name: [(value) => typeof value === "string" && /^[\p{L}\p{N}][\p{L}\p{N} .,'&-]{1,59}$/u.test(value), "2 to 60 letters, digits, spaces or . , ' & -"],
  colour: [(value) => /^#[0-9a-f]{6}$/i.test(value) && 1.05 / (luminance(value) + 0.05) >= 4.5, "a dark colour like #7a2e5d, so that white text on it can be read"],
  area: [(value) => typeof value === "string" && value.length > 1 && value.length <= 80, "a few words"],
  lat: [between(-85, 85), "a latitude"], lon: [between(-180, 180), "a longitude"],
  opens: [clock, "a time like 07:00"], closes: [clock, "a time like 19:00"],
  slotMin: [between(5, 120), "5 to 120 minutes"], noticeMin: [between(0, 1440), "0 to 1440 minutes"], keepMin: [between(15, 720), "15 to 720 minutes"],
  fee: [between(0, 1_000_000), "a number in rupees"], contrast: [yesNo, "true or false"], stepFree: [yesNo, "true or false"], most: [between(1, 60), "1 to 60 patients"],
  busy: [between(0, 1), "a share from 0 to 1"], forHelpers: [between(0, 1), "a share from 0 to 1"],
  group: [(value) => between(1, 60)(value?.from) && between(0, 1_000_000)(value?.fee) && between(1, 60)(value?.most) && between(0, 1)(value?.held), "from, fee, most and held"],
};

/** What is wrong with somebody's settings: [] when they are fine. */
export const problemsOf = (centre) => Object.entries(RULES).filter(([name, [fits]]) => !fits(centre?.[name])).map(([name, [, words]]) => `${name} must be ${words}`);

/** SCAN_CENTRE names one of ours, or holds a new centre's own settings as JSON. { id, centre }, or null. */
export function centreFrom(text = "") {
  if (Object.hasOwn(CENTRES, text)) return { id: text, centre: CENTRES[text] };
  let centre;
  try { centre = JSON.parse(text); } catch { return null; }
  if (problemsOf(centre).length) return null;
  const { id, ...facts } = Object.fromEntries(Object.keys(RULES).map((name) => [name, centre[name]])); // Nothing else gets in.
  return { id, centre: facts };
}

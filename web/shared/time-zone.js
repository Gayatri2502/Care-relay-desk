const formats = new Map();
const format = (zone, options) => {
  const key = zone + JSON.stringify(options);
  if (!formats.has(key)) formats.set(key, new Intl.DateTimeFormat("en-GB", { timeZone: zone, ...options }));
  return formats.get(key);
};
const dayOf = (ms, zone) => format(zone, { year: "numeric", month: "2-digit", day: "2-digit" }).format(ms);

/** "10:45" at the provider's place. */
export const timeIn = (ms, zone) => format(zone, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(ms);

/** "10:45", "tomorrow, 10:45" or "Fri 8 Jan, 10:45". */
export function whenIn(ms, zone, now) {
  const day = dayOf(ms, zone);
  if (day === dayOf(now, zone)) return timeIn(ms, zone);
  if (day === dayOf(now + 86_400_000, zone)) return `tomorrow, ${timeIn(ms, zone)}`;
  return `${format(zone, { weekday: "short", day: "numeric", month: "short" }).format(ms).replace(",", "")}, ${timeIn(ms, zone)}`;
}

/** "Today", "Tomorrow" or "Fri 8 Jan". */
export function dayIn(ms, zone, now) {
  const day = dayOf(ms, zone);
  if (day === dayOf(now, zone)) return "Today";
  if (day === dayOf(now + 86_400_000, zone)) return "Tomorrow";
  return format(zone, { weekday: "short", day: "numeric", month: "short" }).format(ms).replace(",", "");
}

/** "2027-01-05" as "Tuesday, 5 January". */
export function dayText(day, today) {
  const name = new Date(`${day}T00:00:00Z`).toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  return day === today ? `Today, ${name}` : name;
}

/** "25 min" or "2 h 5 min". */
export function longText(minutes) {
  const whole = Math.max(0, Math.round(minutes));
  if (whole < 60) return `${whole} min`;
  return `${Math.floor(whole / 60)} h${whole % 60 ? ` ${whole % 60} min` : ""}`;
}

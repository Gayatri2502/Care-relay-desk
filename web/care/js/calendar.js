// A booked visit as a calendar file (.ics), so a phone can remind the patient when this page is closed.
// It says where and when, and never what kind of care it is: calendars are often shared.
const MINUTE = 60_000;

/** 1798434671000 as 20261228T051111Z. */
const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]|\.\d+/g, "");
const clean = (text) => String(text).replace(/\\/g, "\\\\").replace(/([;,])/g, "\\$1").replace(/\r?\n/g, "\\n");

/** The format allows 75 bytes in a line. A longer one goes on in the next line, after a space. */
function fold(line) {
  const lines = [""];
  let size = 0;
  for (const letter of line) {
    const bytes = new TextEncoder().encode(letter).length;
    if (size + bytes > 74) { lines.push(" "); size = 1; }
    lines[lines.length - 1] += letter;
    size += bytes;
  }
  return lines.join("\r\n");
}

const alarm = (before, text) => ["BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${clean(text)}`, `TRIGGER:-PT${Math.round(before / MINUTE)}M`, "END:VALARM"];

/** "turn" goes up with each change, so a second file moves the first entry instead of adding one. */
export function calendarFile({ id, turn, now, start, minutes, leaveBy, name, area }) {
  const text = `Visit at ${name}`;
  return `${[
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Care relay desk//Demo//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", "BEGIN:VEVENT",
    `UID:${id}@care-relay-demo`, `SEQUENCE:${turn}`, `DTSTAMP:${stamp(now)}`, `DTSTART:${stamp(start)}`, `DTEND:${stamp(start + minutes * MINUTE)}`,
    `SUMMARY:${clean(text)}`, `LOCATION:${clean(area ? `${name}, ${area}` : name)}`,
    `DESCRIPTION:${clean("This is a demo with invented providers, not an actual appointment. To move or cancel it, use My visits on the website. This entry does not change by itself.")}`,
    ...alarm(24 * 60 * MINUTE, `Tomorrow: ${text}`), ...alarm(start - leaveBy + 10 * MINUTE, `Leave in 10 minutes: ${text}`),
    "END:VEVENT", "END:VCALENDAR",
  ].map(fold).join("\r\n")}\r\n`;
}

/** Saves a text as a file, in the same tab. */
export function saveFile(name, text, type = "text/calendar;charset=utf-8") {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([text], { type }));
  link.download = name;
  link.hidden = true;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

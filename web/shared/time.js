const IST = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});

/** Turns a timestamp into text such as "10:10", always in Indian time. */
export const clockText = (ms) => IST.format(ms);

export const MINUTE = 60_000;
export const minutesBetween = (from, to) => Math.round((to - from) / MINUTE);
export const minutesText = (n) => `${n} ${n === 1 ? "minute" : "minutes"}`;

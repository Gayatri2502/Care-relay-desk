import { DemoClock } from "../../shared/demo-clock.js";
import { clockText } from "../../shared/time.js";

const KEY = "demo-now";

/**
 * The same demo time as on the care site. That site owns the clock and passes its time in
 * the address. This tab remembers it, so the time stays right from page to page.
 */
export function demoClock() {
  const clock = new DemoClock();
  const passed = new URLSearchParams(location.search).get("now");
  try {
    if (/^\d{13}$/.test(passed ?? "")) sessionStorage.setItem(KEY, passed);
    clock.set(Number(sessionStorage.getItem(KEY)));
  } catch {
    clock.set(Number(passed)); // Storage is blocked: right for this page only.
  }
  for (const el of document.querySelectorAll("[data-demo-time]")) el.textContent = clockText(clock.now());
  return clock;
}

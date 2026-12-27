/**
 * Small notices for routine news, such as "Changes saved". They go away by themselves. Anything
 * that needs a decision, or that somebody must not miss, belongs in a pop-up (sheet.js).
 */
const ICONS = {
  good: '<svg class="line" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>',
  bad: '<svg class="line" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 7v6M12 16.8v.2"/><circle cx="12" cy="12" r="9"/></svg>',
  time: '<svg class="line" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.2 2"/></svg>',
};
const MOST = 3;
let place = null;

function open() {
  if (!place) {
    place = document.createElement("div");
    place.className = "toasts";
    place.popover = "manual"; // The top layer, so a notice is never behind a pop-up.
    place.setAttribute("role", "status");
    place.setAttribute("aria-live", "polite");
    document.body.append(place);
  }
  if (place.matches(":popover-open")) place.hidePopover();
  place.showPopover();
  return place;
}

/** tone: "good", "bad" or "time" (a reminder). */
export function toast(text, tone = "good") {
  if (!text) return;
  const list = open();
  for (const old of list.children) if (old.dataset.text === text) old.remove(); // The same notice twice is one notice.
  const item = document.createElement("div");
  item.className = `toast glass thick ${tone}`;
  item.dataset.text = text;
  if (tone === "bad") item.setAttribute("role", "alert");
  item.innerHTML = ICONS[tone];
  const words = document.createElement("p");
  words.textContent = text;
  item.append(words);
  list.append(item);
  while (list.children.length > MOST) list.firstElementChild.remove();
  let timer;
  const leave = () => {
    item.classList.add("gone");
    setTimeout(() => { item.remove(); if (!list.children.length && list.matches(":popover-open")) list.hidePopover(); }, 220);
  };
  const wait = () => { timer = setTimeout(leave, tone === "good" ? 4000 : 8000); };
  item.addEventListener("pointerenter", () => clearTimeout(timer));
  item.addEventListener("pointerleave", wait);
  item.addEventListener("click", leave);
  wait();
}

/**
 * Draws a screen again by changing only what is different. The buttons, fields and lists that stay
 * are the same elements as before, so the focus, the scrolling, the open parts and what somebody
 * typed stay too, and a switch or a chosen button can move to its new state instead of jumping.
 */
const NAMES = ["row", "table", "provider", "hospital", "offer", "visit", "careVisit", "form"];

/** What makes an element itself, so a row is never turned into another person's row. */
function keyOf(node) {
  if (node.nodeType !== 1) return "";
  if (node.id) return `#${node.id}`;
  const { do: action, value = "" } = node.dataset;
  if (action) return `do ${action} ${value}`;
  const name = NAMES.find((item) => node.dataset[item]);
  return name ? `${name} ${node.dataset[name]}` : "";
}
const same = (a, b) => a.nodeName === b.nodeName && keyOf(a) === keyOf(b);

/** The page decides what these fields hold. The others keep what somebody typed. */
const led = (field) => field.dataset.input !== undefined || field.dataset.change !== undefined;
const chosen = (select) => [...select.options].find((item) => item.defaultSelected)?.value;

/** What markProblems() in sheet.js wrote beside a field. News from the server must not wipe it away. */
const isProblem = (node) => node.nodeType === 1 && node.classList.contains("form-problem");
const isMarked = (field) => Boolean(field.getAttribute("aria-describedby")?.includes("form-problem"));

function matchAttributes(from, to) {
  const stays = isMarked(from) ? ["aria-busy", "aria-invalid", "aria-describedby"] : ["aria-busy"];
  for (const { name, value } of to.attributes) if (!stays.includes(name) && from.getAttribute(name) !== value) from.setAttribute(name, value);
  for (const { name } of [...from.attributes]) {
    // A button that still works, and a part that somebody opened, stay as they are.
    if (!to.hasAttribute(name) && !stays.includes(name) && !(name === "open" && from.localName === "details")) from.removeAttribute(name);
  }
}

function matchElement(from, to) {
  const field = from.localName;
  if (field === "input") {
    const box = ["checkbox", "radio"].includes(from.type);
    const changed = box ? from.defaultChecked !== to.defaultChecked : from.defaultValue !== to.defaultValue;
    matchAttributes(from, to);
    if (!changed && !led(to)) return;
    if (box) from.checked = to.defaultChecked;
    else if (from.value !== to.defaultValue) from.value = to.defaultValue;
    return;
  }
  const before = field === "select" ? chosen(from) : field === "textarea" ? from.defaultValue : "";
  matchAttributes(from, to);
  matchChildren(from, to);
  if (field === "select" && (led(to) || before !== chosen(to))) from.value = to.value;
  if (field === "textarea" && before !== to.defaultValue) from.value = to.defaultValue;
}

function matchChildren(from, to) {
  const old = [...from.childNodes].filter((node) => !isProblem(node));
  const next = [...to.childNodes].map((node) => {
    const at = old.findIndex((item) => same(item, node));
    return [node, at < 0 ? null : old.splice(at, 1)[0]];
  });
  for (const node of old) node.remove(); // First, so that what stays is not moved without need.
  let place = from.firstChild;
  for (const [node, kept] of next) {
    if (!kept) { from.insertBefore(node, place); continue; }
    while (place && place !== kept && isProblem(place)) place = place.nextSibling;
    if (kept === place) place = place.nextSibling; else from.insertBefore(kept, place);
    if (kept.nodeType === 1) matchElement(kept, node);
    else if (kept.data !== node.data) kept.data = node.data;
  }
}

/** Makes the inside of an element the same as this HTML. */
export function morph(root, html) {
  const template = document.createElement("template");
  template.innerHTML = html;
  matchChildren(root, template.content);
}

const calm = globalThis.matchMedia?.("(prefers-reduced-motion: reduce)");
/** A new screen comes in with one short, quiet movement. */
export function arrive(...elements) {
  if (calm?.matches) return;
  for (const element of elements) element?.animate([{ opacity: 0, transform: "translateY(6px)" }, { opacity: 1, transform: "none" }], { duration: 200, easing: "cubic-bezier(.2, 0, 0, 1)" });
}

/** Scrolls each long row or list to the item that is chosen in it. The page itself does not move. */
export function showChosen(root, lists = ".days, .times-box, .segments, .side") {
  for (const list of root.querySelectorAll(lists)) {
    const item = list.querySelector('[aria-pressed="true"], [aria-current]');
    if (!item) continue;
    const [box, one] = [list.getBoundingClientRect(), item.getBoundingClientRect()];
    if (one.left < box.left || one.right > box.right) list.scrollLeft += one.left - box.left - (box.width - one.width) / 2;
    if (one.top < box.top || one.bottom > box.bottom) list.scrollTop += one.top - box.top - (box.height - one.height) / 2;
  }
}

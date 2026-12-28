// One pop-up in the middle of the page, for every question and form. Nothing opens another tab
// or window. Small news goes to toast.js instead.
import { esc } from "./html.js";

const CLOSE = '<button class="icon-button sheet-close" type="button" data-sheet-close aria-label="Close"><svg class="line" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button>';
/** done: it worked. ask: a question. danger: a question about something that cannot be undone. */
const BADGE = {
  done: '<path d="m6.5 12.5 3.8 3.8 7.4-8"/>',
  ask: '<path d="M9.4 9.4a2.7 2.7 0 1 1 3.9 2.6c-.9.5-1.3 1-1.3 2M12 17v.1"/>',
  danger: '<path d="M12 7.5v5.2M12 16.4v.1"/>',
};
const badge = (tone) => (BADGE[tone] ? `<span class="badge ${tone}" aria-hidden="true"><svg class="line" viewBox="0 0 24 24">${BADGE[tone]}</svg></span>` : "");

/** A way to find a button again after the page was drawn again. */
function wayTo(element) {
  if (!element || element === document.body) return null;
  if (element.id) return `#${CSS.escape(element.id)}`;
  const { do: name, value } = element.dataset;
  return name ? `[data-do="${name}"]${value === undefined ? "" : `[data-value="${CSS.escape(value)}"]`}` : null;
}

export class Sheet {
  /** onClose runs when the visitor closes it with the button, Escape or a click outside. */
  constructor({ onClose = () => {} } = {}) {
    this.key = null;
    this.dialog = document.createElement("dialog");
    this.dialog.className = "sheet glass thick panel-sheet";
    this.dialog.setAttribute("aria-labelledby", "sheet-title");
    document.body.append(this.dialog);
    // A press that starts inside, for example while someone selects text, never closes it. Neither
    // does a press outside once something was typed.
    let outside = false;
    let typed = false;
    this.fresh = () => { typed = false; };
    this.dialog.addEventListener("input", () => { typed = true; });
    this.dialog.addEventListener("pointerdown", (event) => { outside = event.target === this.dialog; });
    this.dialog.addEventListener("click", (event) => {
      if (event.target.closest("[data-sheet-close]") || (event.target === this.dialog && outside && !typed)) this.dialog.close();
    });
    this.dialog.addEventListener("close", () => {
      if (this.dialog.open) return;
      const byVisitor = this.key !== null;
      this.key = null;
      this.#goBack();
      this.#empty();
      if (byVisitor) onClose();
    });
  }

  /** After the closing movement, so no second title or field with the same id stays behind. */
  async #empty() {
    await Promise.allSettled(this.dialog.getAnimations().map((item) => item.finished));
    if (!this.dialog.open) this.dialog.replaceChildren();
  }

  /**
   * Shows a pop-up, or closes it when there is none. The same key keeps what someone typed.
   * The element with data-focus gets the focus. Without one, the title does. "turn" goes up with
   * every try, so the same problem is said again when it happens again. A "live" pop-up follows
   * its text while it is open, for example when somebody else takes a time in it.
   */
  show(sheet) {
    if (!sheet) {
      if (this.key === null) return;
      this.key = null;
      this.dialog.close();
      return;
    }
    if (sheet.key !== this.key) {
      if (this.key === null) this.opener = document.activeElement;
      this.openerWay = this.key === null ? wayTo(this.opener) : this.openerWay;
      this.key = sheet.key;
      this.told = "";
      this.fresh();
      const { tone = "", wide = false } = sheet;
      this.dialog.classList.toggle("wide", wide);
      this.dialog.classList.toggle("short", Boolean(tone));
      this.dialog.setAttribute("role", tone === "danger" || tone === "ask" ? "alertdialog" : "dialog");
      this.#draw(sheet, tone);
      if (!this.dialog.open) this.dialog.showModal();
      this.dialog.scrollTop = 0;
      this.#showChosen();
      (this.dialog.querySelector("[data-focus]") ?? this.dialog.querySelector("#sheet-title")).focus({ preventScroll: true });
    } else if (sheet.live && sheet.html !== this.html) {
      this.#redraw(sheet);
    }
    // Only news: drawing again must not take the focus out of the field that someone types in.
    const told = sheet.problem ? `${sheet.turn ?? 0} ${sheet.problem}` : "";
    if (told === this.told) return;
    this.told = told;
    markProblems(this.dialog, told ? [{ reason: sheet.problem, field: sheet.field }] : []);
  }

  #draw(sheet, tone = "") {
    this.html = sheet.html;
    // Not a header element: a page has only one of those, and this pop-up opens over it.
    this.dialog.innerHTML = `<div class="stack"><div class="sheet-top">${badge(tone)}<h2 id="sheet-title" tabindex="-1">${esc(sheet.title)}</h2>${CLOSE}</div>${sheet.html}</div>`;
  }

  /** Changes the text, and leaves what was typed, the focus, the scrolling and the open parts as they were. */
  #redraw(sheet) {
    const lists = () => [...this.dialog.querySelectorAll(".days, .times-box")];
    const open = [...this.dialog.querySelectorAll("details")].map((item) => item.open);
    const scrolled = lists().map((item) => [item.scrollLeft, item.scrollTop]);
    const top = this.dialog.scrollTop;
    const inside = this.dialog.contains(document.activeElement);
    const way = wayTo(document.activeElement);
    const typed = [...this.dialog.querySelectorAll("input[id]")].filter((item) => item.value !== item.defaultValue).map((item) => [item.id, item.value]);
    this.told = "";
    this.#draw(sheet, sheet.tone);
    for (const [id, value] of typed) { const field = document.getElementById(id); if (field) field.value = value; }
    for (const [i, item] of lists().entries()) [item.scrollLeft, item.scrollTop] = scrolled[i] ?? [0, 0];
    for (const [i, item] of [...this.dialog.querySelectorAll("details")].entries()) item.open = open[i] ?? false;
    this.#showChosen();
    this.dialog.scrollTop = top;
    if (inside) ((way && this.dialog.querySelector(way)) ?? this.dialog.querySelector("#sheet-title")).focus({ preventScroll: true });
  }

  /** Scrolls a long list of days or times to the one that is chosen. */
  #showChosen() {
    for (const list of this.dialog.querySelectorAll(".days, .times-box")) {
      const chosen = list.querySelector('[aria-pressed="true"]');
      if (!chosen) continue;
      const [box, item] = [list.getBoundingClientRect(), chosen.getBoundingClientRect()];
      if (item.left < box.left || item.right > box.right) list.scrollLeft += item.left - box.left - (box.width - item.width) / 2;
      if (item.top < box.top || item.bottom > box.bottom) list.scrollTop += item.top - box.top - (box.height - item.height) / 2;
    }
  }

  #goBack() {
    const target = this.opener?.isConnected ? this.opener : this.openerWay && document.querySelector(this.openerWay);
    (target ?? document.querySelector("h1"))?.focus({ preventScroll: true });
    this.opener = null;
  }
}

/* ---- What is wrong with a form ---- */

/** Says it beside each field, keeps everything that was typed, and goes to the first one. */
export function markProblems(root, problems) {
  for (const old of root.querySelectorAll(".form-problem")) old.remove();
  for (const old of root.querySelectorAll("[aria-invalid]")) {
    old.removeAttribute("aria-invalid");
    const hints = (old.getAttribute("aria-describedby") ?? "").split(" ").filter((id) => id && !id.startsWith("form-problem"));
    if (hints.length) old.setAttribute("aria-describedby", hints.join(" ")); else old.removeAttribute("aria-describedby");
  }
  let first = null;
  for (const [i, { reason, field }] of problems.entries()) {
    const line = document.createElement("p");
    line.className = "error form-problem";
    line.id = `form-problem-${i}`;
    if (!i) line.setAttribute("role", "alert");
    line.textContent = reason;
    const input = field && root.querySelector(`[name="${CSS.escape(field)}"]`);
    if (input) {
      (input.closest(".field, fieldset") ?? input).append(line);
      input.setAttribute("aria-invalid", "true");
      input.setAttribute("aria-describedby", `${line.id} ${input.getAttribute("aria-describedby") ?? ""}`.trim());
      first ??= input;
    } else {
      const last = [...root.querySelectorAll(".actions")].at(-1);
      if (last) last.before(line); else (root.querySelector(".stack") ?? root).append(line);
    }
  }
  first?.focus();
}

/** Fields that must have an answer and don't: [{ field, reason }]. Nothing is sent before they do. */
export function missingIn(form) {
  const missing = [...form.querySelectorAll("[required]")].filter((item) => !item.value.trim())
    .map((item) => ({ field: item.name, reason: `Please fill in "${form.querySelector(`label[for="${item.id}"]`)?.textContent.trim() ?? item.name}".` }));
  for (const group of form.querySelectorAll("fieldset[data-required]")) {
    const [one] = group.querySelectorAll("input");
    if (!group.querySelector("input:checked")) missing.push({ field: one.name, reason: "Please choose at least one." });
  }
  return missing;
}

/** Links to other websites ask first, then open in this same tab. */
export function keepOneTab() {
  const sheet = new Sheet();
  document.addEventListener("click", (event) => {
    const link = event.target.closest("a[href]");
    if (!link || link.dataset.leave !== undefined || !/^https?:$/.test(link.protocol) || link.origin === location.origin) return;
    event.preventDefault();
    sheet.show({
      key: link.href, title: `Go to ${link.hostname}?`, tone: "ask",
      html: `<p>This link is on another website. It opens in this same tab. Use your browser's Back button to return.</p>
        <div class="actions"><a class="button primary" data-leave href="${esc(link.href)}">Go to the website</a><button class="button" type="button" data-sheet-close>Stay here</button></div>`,
    });
  });
}

/* ---- Small pieces that the panels' forms share ---- */
export const input = ({ name, label, value = "", type = "text", hint = "", more = "" }) => `
  <div class="field"><label for="f-${name}">${esc(label)}</label>
    <input id="f-${name}" name="${name}" type="${type}" value="${esc(value)}" autocomplete="off" ${hint ? `aria-describedby="f-${name}-hint"` : ""} ${more}>
    ${hint ? `<p class="small" id="f-${name}-hint">${esc(hint)}</p>` : ""}</div>`;
export const select = ({ name, label, options, value = "", more = "" }) => `
  <div class="field"><label for="f-${name}">${esc(label)}</label>
    <select id="f-${name}" name="${name}" ${more}>${options.map(([id, text]) => `<option value="${esc(id)}" ${String(id) === String(value) ? "selected" : ""}>${esc(text)}</option>`).join("")}</select></div>`;
export const area = ({ name, label, value = "", max = 300, more = "" }) => `
  <div class="field"><label for="f-${name}">${esc(label)}</label><textarea id="f-${name}" name="${name}" rows="3" maxlength="${max}" ${more}>${esc(value)}</textarea></div>`;
/** Boxes to tick. At least one is needed. */
export const ticks = ({ name, label, options, chosen = [] }) => `
  <fieldset class="ticks" data-required><legend>${esc(label)}</legend>${options.map(([id, text]) => `<label><input type="checkbox" name="${name}" value="${esc(id)}" ${chosen.includes(id) ? "checked" : ""}> ${esc(text)}</label>`).join("")}</fieldset>`;

/** A form's answers. A name that is ticked more than once becomes a list. */
export function readForm(form) {
  const data = new FormData(form);
  return Object.fromEntries([...new Set(data.keys())].map((name) => {
    const all = data.getAll(name);
    return [name, form.querySelector(`[name="${CSS.escape(name)}"]`)?.type === "checkbox" ? all : all[0]];
  }));
}

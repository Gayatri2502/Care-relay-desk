// One pop-up inside the page, for every question and form. Nothing opens another tab or window.
import { esc } from "./html.js";

const CLOSE = '<button class="icon-button sheet-close" type="button" data-sheet-close aria-label="Close"><svg class="line" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg></button>';

/** A way to find a button again after the page was drawn again. */
function wayTo(element) {
  if (!element || element === document.body) return null;
  if (element.id) return `#${CSS.escape(element.id)}`;
  const { do: name, value } = element.dataset;
  return name ? `[data-do="${CSS.escape(name)}"]${value === undefined ? "" : `[data-value="${CSS.escape(value)}"]`}` : null;
}

export class Sheet {
  /** onClose runs when the visitor closes it with the button, Escape or a click outside. */
  constructor({ onClose = () => {} } = {}) {
    this.key = null;
    this.dialog = document.createElement("dialog");
    this.dialog.className = "sheet glass thick panel-sheet";
    this.dialog.setAttribute("aria-labelledby", "sheet-title");
    document.body.append(this.dialog);
    this.dialog.addEventListener("click", (event) => {
      if (event.target === this.dialog || event.target.closest("[data-sheet-close]")) this.dialog.close();
    });
    this.dialog.addEventListener("close", () => {
      if (this.dialog.open) return;
      const byVisitor = this.key !== null;
      this.key = null;
      this.dialog.replaceChildren(); // No second title or field with the same id stays behind.
      this.#goBack();
      if (byVisitor) onClose();
    });
  }

  /** Shows a pop-up, or closes it when there is none. The same key keeps what someone typed. */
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
      this.dialog.innerHTML = `<div class="stack"><header class="sheet-top"><h2 id="sheet-title" tabindex="-1">${esc(sheet.title)}</h2>${CLOSE}</header>${sheet.html}</div>`;
      if (!this.dialog.open) this.dialog.showModal();
      this.dialog.scrollTop = 0;
      this.dialog.querySelector("#sheet-title").focus({ preventScroll: true });
    }
    this.#problem(sheet.problem, sheet.field);
  }

  /** Says what is wrong beside its field, and keeps everything else that was typed. */
  #problem(reason, field) {
    for (const old of this.dialog.querySelectorAll(".sheet-problem")) old.remove();
    for (const old of this.dialog.querySelectorAll("[aria-invalid]")) { old.removeAttribute("aria-invalid"); old.removeAttribute("aria-errormessage"); }
    if (!reason) return;
    const line = document.createElement("p");
    line.className = "error sheet-problem";
    line.id = "sheet-problem";
    line.setAttribute("role", "alert");
    line.textContent = reason;
    const input = field && this.dialog.querySelector(`[name="${CSS.escape(field)}"]`);
    if (input) {
      (input.closest(".field, fieldset") ?? input).append(line);
      input.setAttribute("aria-invalid", "true");
      input.setAttribute("aria-errormessage", "sheet-problem");
      input.focus();
    } else {
      (this.dialog.querySelector(".actions") ?? this.dialog.firstElementChild.lastElementChild).before(line);
    }
  }

  #goBack() {
    const target = this.opener?.isConnected ? this.opener : this.openerWay && document.querySelector(this.openerWay);
    (target ?? document.querySelector("h1"))?.focus({ preventScroll: true });
    this.opener = null;
  }
}

/** Links to other websites ask first, then open in this same tab. */
export function keepOneTab() {
  const sheet = new Sheet();
  document.addEventListener("click", (event) => {
    const link = event.target.closest("a[href]");
    if (!link || link.dataset.leave !== undefined || !/^https?:$/.test(link.protocol) || link.origin === location.origin) return;
    event.preventDefault();
    sheet.show({
      key: link.href, title: `Go to ${link.hostname}?`,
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
export const area = ({ name, label, value = "", max = 300 }) => `
  <div class="field"><label for="f-${name}">${esc(label)}</label><textarea id="f-${name}" name="${name}" rows="3" maxlength="${max}">${esc(value)}</textarea></div>`;

/** A form's answers. A name that is ticked more than once becomes a list. */
export function readForm(form) {
  const data = new FormData(form);
  return Object.fromEntries([...new Set(data.keys())].map((name) => {
    const all = data.getAll(name);
    return [name, form.querySelector(`[name="${CSS.escape(name)}"]`)?.type === "checkbox" ? all : all[0]];
  }));
}

const MAP = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };

/** Escapes text before it joins an HTML string. */
export const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (c) => MAP[c]);

/** Fills every [data-brand] element with a name from config.js. */
export function fillBrand(name) {
  for (const el of document.querySelectorAll("[data-brand]")) el.textContent = name;
}

/** The shape of a list that is on its way. A screen reader hears one word instead. */
export const loadingRows = (count = 3) => `<div class="loading" role="status"><span class="sr">Loading</span>${"<i></i>".repeat(count)}</div>`;

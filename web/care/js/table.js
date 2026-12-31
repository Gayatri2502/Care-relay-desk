/**
 * The panels' tables: search, filters, sorting and pages. The rows are already on this page, so
 * nothing waits for the server.
 *
 * A table is { id, rows, columns, filters, words, sort, empty, open, tools }:
 *   columns   [{ id, label, cell(row), value(row), wide, num }]. value makes it sortable, wide
 *             ones are left out on a phone.
 *   filters   [{ id, label, options: [[value, label]], fits(row, value) }]
 *   words     the text of a row that the search looks in
 *   open      [action, id(row)]: what a press on the row does
 */
import { esc } from "../../shared/html.js";

const SIZE = 12;
const ICON = '<svg class="line" viewBox="0 0 24 24" aria-hidden="true"><path d="m8 10 4-4 4 4M8 14l4 4 4-4"/></svg>';
export const freshTable = (more = {}) => ({ word: "", filters: {}, sort: "", down: false, page: 0, ...more });

function chosenRows({ rows, columns, filters = [], words, sort }, state) {
  const asked = state.word.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const fits = rows.filter((row) => filters.every(({ id, fits: rule }) => !state.filters[id] || rule(row, state.filters[id]))
    && (!asked.length || asked.every((word) => words(row).toLowerCase().includes(word))));
  const [id, down] = state.sort ? [state.sort, state.down] : sort ?? [];
  const by = columns.find((column) => column.id === id)?.value;
  if (!by) return { fits, id: "", down: false };
  const order = (a, b) => (typeof a === "string" ? a.localeCompare(b, "en", { numeric: true }) : a - b);
  return { fits: fits.map((row, i) => ({ row, i, key: by(row) })).sort((a, b) => (down ? -1 : 1) * order(a.key, b.key) || a.i - b.i).map(({ row }) => row), id, down };
}

export function table(panel, spec) {
  const { id, title, columns, filters = [], words, empty = "Nothing here yet.", open, tools = "", size = SIZE } = spec;
  const state = panel.tables[id] ??= freshTable();
  const { fits, id: sorted, down } = chosenRows(spec, state);
  const pages = Math.max(1, Math.ceil(fits.length / size));
  const page = Math.min(state.page, pages - 1);
  const rows = fits.slice(page * size, (page + 1) * size);
  const wide = (column) => (column.wide ? " wide" : "");
  const used = state.word || Object.values(state.filters).some(Boolean);
  return `<section class="table-box glass thick" data-table="${id}">
    <header class="table-top"><h2>${esc(title)} <span class="total num">${fits.length}</span></h2>
      ${words ? `<label class="sr" for="${id}-word">Search ${esc(title.toLowerCase())}</label><input class="search" id="${id}-word" type="search" value="${esc(state.word)}" placeholder="Search" data-input="tableSearch" data-table-id="${id}" autocomplete="off">` : ""}
      ${filters.map((filter) => `<label class="sr" for="${id}-${filter.id}">${esc(filter.label)}</label><select id="${id}-${filter.id}" data-change="tableFilter" data-table-id="${id} ${filter.id}"><option value="">${esc(filter.label)}: all</option>${filter.options.map(([value, label]) => `<option value="${esc(value)}" ${state.filters[filter.id] === String(value) ? "selected" : ""}>${esc(label)}</option>`).join("")}</select>`).join("")}
      ${tools}</header>
    ${rows.length ? `<div class="scroll"><table><thead><tr>${columns.map((column) => `<th scope="col" class="${column.num ? "num right" : ""}${wide(column)}" ${column.value ? `aria-sort="${sorted === column.id ? (down ? "descending" : "ascending") : "none"}"` : ""}>${column.value ? `<button type="button" id="${id}-by-${column.id}" data-do="tableSort" data-value="${id} ${column.id}">${esc(column.label)}${ICON}</button>` : column.label ? esc(column.label) : '<span class="sr">Actions</span>'}</th>`).join("")}</tr></thead>
      <tbody>${rows.map((row) => `<tr data-row="${esc(row.id ?? "")}" ${open ? `data-do="${open[0]}" data-value="${esc(open[1](row))}"` : ""}>${columns.map((column) => `<td class="${column.num ? "num right" : ""}${wide(column)}${column.label ? "" : " row-actions"}">${column.cell(row)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`
    : `<p class="empty">${used ? `Nothing fits. <button class="text-button inline" type="button" data-do="tableClear" data-value="${id}">Clear the search</button>` : esc(empty)}</p>`}
    ${pages > 1 ? `<nav class="pages num" aria-label="Pages of ${esc(title.toLowerCase())}"><span>${page * size + 1} to ${page * size + rows.length} of ${fits.length}</span>
      <button class="button mini" type="button" id="${id}-back" data-do="tablePage" data-value="${id} ${page - 1}" ${page ? "" : "disabled"}>Previous</button><button class="button mini" type="button" id="${id}-next" data-do="tablePage" data-value="${id} ${page + 1}" ${page < pages - 1 ? "" : "disabled"}>Next</button></nav>` : ""}
  </section>`;
}

const OK = { ok: true };
const change = (panel, id, values) => { panel.tables[id] = { ...freshTable(), ...panel.tables[id], ...values }; return OK; };
/** What the parts of a table do. "from" is the search box or the filter that was used. */
export const tableActions = {
  tableSearch: (panel, word, from) => change(panel, from.dataset.tableId, { word, page: 0 }),
  tableFilter: (panel, value, from) => { const [id, name] = from.dataset.tableId.split(" "); return change(panel, id, { page: 0, filters: { ...panel.tables[id]?.filters, [name]: value } }); },
  tableSort: (panel, value) => { const [id, sort] = value.split(" "); const old = panel.tables[id]; return change(panel, id, { sort, down: old?.sort === sort && !old.down, page: 0 }); },
  tablePage: (panel, value) => { const [id, page] = value.split(" "); return change(panel, id, { page: Number(page) }); },
  tableClear: (panel, id) => change(panel, id, { word: "", filters: {}, page: 0 }),
};

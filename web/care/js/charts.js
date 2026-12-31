/**
 * The two charts of the reports: columns for days, and bars for groups. One colour, one scale
 * that starts at zero, and the same numbers as a table for whoever prefers to read them.
 *
 * rows: [{ label, value, note, mark }]. "note" is the text of the small window that opens over a
 * bar. "mark" writes the value on a column, so not every column needs a number.
 */
import { esc } from "../../shared/html.js";

const share = (value, most) => `${most ? ((value / most) * 100).toFixed(1) : 0}%`;
const tip = (row) => `<span class="tip" aria-hidden="true"><b>${esc(row.label)}</b> ${esc(row.note ?? row.value)}</span>`;
const words = (row) => `${row.label}: ${row.note ?? row.value}`;

const DRAW = {
  columns(rows, most) {
    const top = most <= 5 ? Math.max(most, 1) : Math.ceil(most / 5) * 5;
    return `<div class="plot"><div class="scale num small" aria-hidden="true"><span>${top}</span><span>0</span></div>
      <ol class="cols">${rows.map((row) => `<li tabindex="0" aria-label="${esc(words(row))}"><span class="slot"><span class="col" style="height:${share(row.value, top)}">${row.mark ? `<b class="num small">${row.value}</b>` : ""}</span></span><span class="tick small ${row.now ? "now" : ""}">${esc(row.short ?? row.label)}</span>${tip(row)}</li>`).join("")}</ol></div>`;
  },
  bars: (rows, most) => `<ol class="bars">${rows.map((row) => `<li tabindex="0" aria-label="${esc(words(row))}"><span class="small">${esc(row.label)}</span><span class="track"><span class="bar" style="width:${share(row.value, most)}"></span></span><b class="num small">${row.value}</b>${tip(row)}</li>`).join("")}</ol>`,
};

/** A chart, or its table after someone asked for that. */
export function chart(panel, { id, kind, title, note = "", unit, rows }) {
  const asTable = panel.asTable?.[id];
  const total = rows.reduce((sum, row) => sum + row.value, 0);
  return `<section class="glass thick pane stack tight" data-chart="${id}">
    <div class="pane-top"><h2>${esc(title)}</h2><button class="text-button inline small" type="button" id="chart-${id}" data-do="chartTable" data-value="${id}">${asTable ? "Show the chart" : "Show as a table"}</button></div>
    ${note ? `<p class="small">${esc(note)}</p>` : ""}
    ${!total ? '<p class="empty">Nothing to show yet.</p>' : asTable
    ? `<table class="num"><thead><tr><th scope="col">${kind === "columns" ? "Day" : "Group"}</th><th scope="col" class="right">${esc(unit)}</th></tr></thead><tbody>${rows.map((row) => `<tr><th scope="row">${esc(row.label)}</th><td class="right">${row.value}</td></tr>`).join("")}</tbody></table>`
    : DRAW[kind](rows, Math.max(...rows.map((row) => row.value)))}</section>`;
}
export const chartTable = (panel, id) => { panel.asTable = { ...panel.asTable, [id]: !panel.asTable?.[id] }; return { ok: true }; };

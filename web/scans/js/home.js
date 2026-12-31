import { BRAND } from "../../shared/config.js";
import { startGlass } from "../../shared/glass.js";
import { esc, fillBrand } from "../../shared/html.js";
import { days, readDesk } from "./times.js";

fillBrand(BRAND.scans);

async function draw() {
  const list = document.querySelector("#times");
  try {
    const desk = await readDesk();
    const { centre } = desk;
    const all = days(desk);
    list.innerHTML = all.map(({ day, times }) => `<section class="day"><h2>${esc(day)}</h2><ul>${times.map(({ text }) => `<li class="num">${text}</li>`).join("")}</ul></section>`).join("") || "<p>No free time in the next two days.</p>";
    document.querySelector("#copies").hidden = !desk.copies;
    document.querySelector("#area").textContent = centre.area;
    document.querySelector("#rules").innerHTML = [
      ["Open", `<span class="num">${esc(centre.opens)} to ${esc(centre.closes)}</span>`], ["Fee", `₹${esc(centre.fee)}`],
      ["With contrast", centre.contrast ? "Yes" : "No"], ["Entrance", centre.stepFree ? "Step-free" : "Has steps"],
      ["Notice", `${esc(centre.noticeMin)} minutes before`], ["Kept for a patient", `${esc(centre.keepMin)} minutes`], ["From one hospital", `Up to ${esc(centre.most)} patients`],
    ].map(([name, value]) => `<div><dt>${name}</dt><dd>${value}</dd></div>`).join("");
  } catch (error) {
    console.error("The times could not be loaded", error);
    list.innerHTML = "<p>The times did not load. Please reload the page to try again.</p>";
  }
}
draw();
addEventListener("pageshow", (event) => { if (event.persisted) draw(); });
startGlass();

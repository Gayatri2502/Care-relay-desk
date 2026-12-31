import { BRAND } from "../../shared/config.js";
import { startGlass } from "../../shared/glass.js";
import { esc, fillBrand } from "../../shared/html.js";
import { clockText } from "../../shared/time.js";
import { openClinic, ownCode } from "./clinic.js";
import { demoClock } from "./clock.js";

fillBrand(BRAND.clinic);
const clock = demoClock();
const code = ownCode();
document.querySelector("#code").value = code;
document.querySelector("#own-code").textContent = code;

async function draw() {
  const list = document.querySelector("#slots");
  try {
    const { slots, store } = await openClinic();
    const open = new Set((await store.openSlots(code)).map((slot) => slot.slotId));
    list.innerHTML = slots.map((slot) => {
      const inside = `<b class="time num">${clockText(slot.slotStart)}</b><span><b>${esc(slot.clinic.name)}</b><span class="small">${esc(slot.clinic.place)}, ₹${slot.clinic.fee_inr}</span></span>`;
      const started = slot.slotStart <= clock.now();
      return open.has(slot.slotId) && !started
        ? `<li><a class="slot-link" href="book.html?${esc(new URLSearchParams({ slot: slot.slotId, code }))}">${inside}<span class="go">Book</span></a></li>`
        : `<li><div class="slot-link gone">${inside}<span class="go">${started ? "Started" : "Taken"}</span></div></li>`;
    }).join("");
  } catch (error) {
    console.error("Slots could not be loaded", error);
    list.innerHTML = "<li>The times did not load. Please reload the page to try again.</li>";
  }
}
draw();
// Another tab or the booking window may have changed something.
addEventListener("storage", draw);
addEventListener("pageshow", (event) => { if (event.persisted) draw(); });
startGlass();

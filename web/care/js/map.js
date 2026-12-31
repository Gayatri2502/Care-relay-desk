/**
 * The map behind the glass: actual roads, rivers and woods around Satara from OpenStreetMap
 * (data/satara.json). World units are kilometres from the middle of Satara, y is north.
 * Pins and labels sit in a second layer, in screen pixels, so they keep their size.
 */
import { clockText } from "../../shared/time.js";
import { esc } from "../../shared/html.js";

const ground = ({ shapes }) => `
  <path class="woods" d="${esc(shapes.wood)}"/><path class="lake" d="${esc(shapes.lake)}"/><path class="river" d="${esc(shapes.river)}"/>
  ${["lane", "road", "highway"].map((kind) => `<path class="edge ${kind}" d="${esc(shapes[kind])}"/><path class="${kind}" d="${esc(shapes[kind])}"/>`).join("")}`;

export class AreaMap {
  /** How many kilometres to show around the starting place. */
  static ZOOMS = [20, 12, 6, 3];

  constructor(svg, { data, onPick, onPoint = () => {} }) {
    svg.innerHTML = `
      <g data-world>${ground(data)}
        <circle class="ring" r="20" data-ring/>
        <path class="route-edge" data-route/><path class="route" data-route/>
      </g>
      <g data-pins></g>`;
    this.svg = svg;
    this.towns = data.towns;
    this.worldLayer = svg.querySelector("[data-world]");
    this.ring = svg.querySelector("[data-ring]");
    this.pinLayer = svg.querySelector("[data-pins]");
    this.routes = svg.querySelectorAll("[data-route]");
    this.camera = { x: 0, y: 0, scale: 14 };
    this.pins = [];
    this.zoom = 0;
    svg.addEventListener("click", (event) => {
      const id = event.target.closest("[data-pin]")?.dataset.pin;
      if (id) return onPick(id);
      const { x, y, scale } = this.camera;
      onPoint({ x: (event.clientX - x) / scale, y: (y - event.clientY) / scale });
    });
  }

  /**
   * Shows a starting place in kilometres, its 20 km limit, and clinics or hospitals. With
   * "nobody", no patient is there yet: the map only looks at that place.
   */
  show({ start, clinics = [], hospitals = [], zoom = 0, nobody = false }) {
    this.start = start;
    this.zoom = zoom;
    this.ring.setAttribute("transform", `translate(${start.x} ${-start.y})`);
    this.ring.style.display = nobody ? "none" : "";
    this.pins = [
      ...this.towns.filter((town) => nobody || Math.hypot(town.x - start.x, town.y - start.y) > 1.5).map((town) => ({ ...town, html: `<text class="town" y="-12" text-anchor="middle">${esc(town.name)}</text>` })),
      { x: start.x, y: start.y + 20, html: nobody ? "" : `<text class="town" y="-9" text-anchor="middle">20 km</text>` },
      ...hospitals.map((hospital) => ({ ...hospital, html: hospitalPin(hospital) })),
      { ...start, html: nobody ? "" : `<circle class="you-halo" r="19"/><circle class="you" r="8.5"/><text class="town" y="${hospitals.length ? -26 : 36}" text-anchor="middle">${esc(start.name)}</text>` },
      ...clinics.map((clinic) => ({ ...clinic, html: clinicPin(clinic) })),
      // Last, so the marked name is above every other pin.
      { ...start, html: `<text class="marked-name" y="-17" text-anchor="middle"></text>` },
    ];
    this.pinLayer.innerHTML = this.pins.map((pin) => `<g>${pin.html}</g>`).join("");
    this.#look();
  }

  /** Marks one pin and draws the drive to it, or clears both. */
  mark(id, { route = "", tone = "good", name = "", x = 0, y = 0 } = {}) {
    for (const path of this.routes) {
      path.setAttribute("d", route);
      path.dataset.tone = tone;
    }
    for (const pin of this.pinLayer.querySelectorAll("[data-pin]")) pin.classList.toggle("on", pin.dataset.pin === id);
    Object.assign(this.pins.at(-1), { x, y });
    this.pinLayer.querySelector(".marked-name").textContent = name;
    this.svg.classList.toggle("marked", Boolean(name));
    this.#place(this.camera);
  }

  /** Zooms in (1) or out (-1). Returns which directions are still possible. */
  changeZoom(step) {
    this.zoom = Math.min(Math.max(this.zoom + step, 0), AreaMap.ZOOMS.length - 1);
    if (this.start) this.#look();
    return { in: this.zoom < AreaMap.ZOOMS.length - 1, out: this.zoom > 0 };
  }

  /** The part of the screen that the glass panels leave free. */
  setFreeSpace(rect) {
    this.free = rect;
    if (this.start) this.#look(true);
  }

  #look(now = false) {
    const { x, y, width, height } = this.free ?? { x: 0, y: 0, width: innerWidth, height: innerHeight };
    const scale = (Math.min(width, height) * 0.45) / AreaMap.ZOOMS[this.zoom];
    const to = { x: x + width / 2 - this.start.x * scale, y: y + height / 2 + this.start.y * scale, scale };
    const from = { ...this.camera };
    cancelAnimationFrame(this.frame);
    if (now || !this.placed || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      this.placed = true;
      return this.#place(to);
    }
    const started = performance.now();
    const tick = (time) => {
      const t = Math.min(Math.max((time - started) / 700, 0), 1);
      const eased = 1 - (1 - t) ** 4;
      this.#place(Object.fromEntries(Object.keys(to).map((key) => [key, from[key] + (to[key] - from[key]) * eased])));
      if (t < 1) this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  }

  #place(camera) {
    this.camera = camera;
    this.worldLayer.setAttribute("transform", `translate(${camera.x} ${camera.y}) scale(${camera.scale})`);
    [...this.pinLayer.children].forEach((node, i) => {
      const { x, y } = this.pins[i];
      node.setAttribute("transform", `translate(${camera.x + x * camera.scale} ${camera.y - y * camera.scale})`);
    });
  }
}

function clinicPin({ id, tone, slotStart, labelLeft }) {
  const label = slotStart ? `<text class="pin-time" x="${labelLeft ? -23 : 23}" y="6" text-anchor="${labelLeft ? "end" : "start"}">${clockText(slotStart)}</text>` : "";
  return `<g class="pin" data-pin="${esc(id)}" data-tone="${esc(tone)}"><circle class="pin-hit" r="24"/><circle class="pin-dot" r="16"/><text class="pin-letter" y="6" text-anchor="middle">${esc(id)}</text>${label}</g>`;
}

/** Its name shows on the map when it is marked. */
const hospitalPin = ({ id, name }) =>
  `<g class="pin hospital" data-pin="${esc(id)}"><circle class="pin-hit" r="12"/><circle class="pin-dot" r="7"/><path class="cross" d="M-3.2 0H3.2M0-3.2V3.2"/><title>${esc(name)}</title></g>`;

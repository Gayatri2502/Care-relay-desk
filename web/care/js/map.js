/**
 * The fictional district map behind the glass. World units are kilometres, y is north.
 * Pins and labels sit in a second layer, in screen pixels, so they keep their size.
 */
import { clockText } from "../../shared/time.js";
import { esc } from "../../shared/html.js";

const STEPS = 14;

// Roads as control points. Routes are slices of these, so a route always follows a road.
const ROADS = {
  junction: [[0, 0], [-2.2, 0.6], [-4.4, 2.2], [-5.2, 3.73]],
  station: [[0, 0], [0.3, 0.95], [1.5, 1.47]],
  south: [[0, 0], [1, -2], [3, -4.5], [3.9, -6.2], [4.81, -7.61]],
  east: [[0, 0], [3.5, -0.9], [8, -1.5], [14, 0.8], [19.8, 3.48]],
  link: [[3, -4.5], [5.5, -3.2], [8, -1.5]],
  hill: [[-17.5, -9.5], [-13, -5.5], [-9, -2], [-6.3, 1.2], [-5.2, 3.73]],
};
const ROUTES = {
  nadipur: { A: [["station", 0, 2]], B: [["junction", 0, 3]], C: [["south", 0, 4]], D: [["east", 0, 4]] },
  mogra: { A: [["south", 2, 0], ["station", 0, 2]], B: [["south", 2, 0], ["junction", 0, 3]], C: [["south", 2, 4]], D: [["link", 0, 2], ["east", 2, 4]] },
  tekdi: { B: [["hill", 0, 4]] },
};
const OTHER_ROADS = [
  [[-45, 9], [-28, 7], [-14, 8.5], [-5.2, 3.73]],
  [[-5.2, 3.73], [-2, 10], [3, 17], [2, 30], [6, 45]],
  [[1.5, 1.47], [6, 6], [12, 13], [24, 19], [45, 22]],
  [[19.8, 3.48], [29, 2], [45, -4]],
  [[4.81, -7.61], [9, -14], [8, -24], [15, -45]],
  [[-17.5, -9.5], [-24, -15], [-34, -17], [-46, -26]],
  [[-13, -5.5], [-9, -13], [-1, -17], [8, -24]],
  [[19.8, 3.48], [22, -8], [18, -19], [8, -24]],
  [[-28, 7], [-30, -4], [-24, -15]],
  [[3, 17], [-10, 19], [-24, 24], [-40, 36]],
  [[12, 13], [3, 17]],
];
const RIVER = [[-90, 34], [-46, 21], [-31, 14.5], [-19, 13.5], [-10.5, 5.2], [-7.6, -4.4], [-1.6, -8.8], [5.8, -12.2], [13.5, -9.6], [23, -13.5], [33, -24], [46, -29], [90, -40]];
const TOWNS = [
  { x: 0, y: 0, r: 2.9, turn: 0.35, gap: 0.42 }, { x: 3, y: -4.5, r: 1.7, turn: 0.9, gap: 0.42 },
  { x: -17.5, y: -9.5, r: 1.2, turn: 0.2, gap: 0.42 }, { x: -5.2, y: 3.73, r: 1.5, turn: 0.6, gap: 0.42 },
  { x: 19.8, y: 3.48, r: 2.4, turn: 0.1, gap: 0.5 }, { x: 3, y: 17, r: 1.8, turn: 0.5, gap: 0.5 },
  { x: 8, y: -24, r: 2, turn: 0.75, gap: 0.5 }, { x: -28, y: 7, r: 1.6, turn: 0.3, gap: 0.5 },
];
const WOODS = [
  { x: -23, y: -4, rx: 5.6, ry: 7.4, turn: 24 }, { x: 13.5, y: 7.2, rx: 4.6, ry: 2.9, turn: -20 },
  { x: -9, y: -21, rx: 8.5, ry: 4.2, turn: 12 }, { x: 28, y: 12, rx: 6, ry: 4, turn: 30 },
  { x: -14, y: 27, rx: 8, ry: 4.4, turn: -14 }, { x: 25, y: -5, rx: 3.6, ry: 5, turn: 10 },
];

/** A smooth curve through the points, as many short straight pieces. */
function curve(points) {
  const out = [points[0]];
  for (let i = 0; i < points.length - 1; i++) {
    const [p0, p1, p2, p3] = [points[i - 1] ?? points[i], points[i], points[i + 1], points[i + 2] ?? points[i + 1]];
    for (let s = 1; s <= STEPS; s++) {
      const t = s / STEPS;
      out.push([0, 1].map((k) => 0.5 * (2 * p1[k] + (p2[k] - p0[k]) * t
        + (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t * t
        + (3 * p1[k] - p0[k] - 3 * p2[k] + p3[k]) * t * t * t)));
    }
  }
  return out;
}
const draw = (points) => "M" + points.map(([x, y]) => `${x.toFixed(3)} ${(-y).toFixed(3)}`).join("L");
const curves = Object.fromEntries(Object.entries(ROADS).map(([name, points]) => [name, curve(points)]));

function routePoints(areaId, clinicId) {
  const parts = ROUTES[areaId]?.[clinicId];
  return parts?.flatMap(([road, from, to]) => {
    const piece = curves[road].slice(Math.min(from, to) * STEPS, Math.max(from, to) * STEPS + 1);
    return from > to ? piece.reverse() : piece;
  });
}

/** Town streets: two sets of parallel lines, cut to a circle. */
function streets({ x, y, r, turn, gap }) {
  let d = "";
  for (const angle of [turn, turn + Math.PI / 2]) {
    const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
    let row = 0;
    for (let offset = -r + gap / 2; offset < r; offset += gap, row++) {
      const half = Math.sqrt(r * r - offset * offset) * (0.74 + 0.26 * Math.abs(Math.sin(row * 2.4 + x)));
      const at = (along) => [x + cos * along - sin * offset, y + sin * along + cos * offset];
      d += draw([at(-half), at(half)]);
    }
  }
  return d;
}

const world = () => {
  const roads = [...Object.values(curves), ...OTHER_ROADS.map(curve)].map(draw).join("");
  const wood = ({ x, y, rx, ry, turn }) => `<ellipse cx="${x}" cy="${-y}" rx="${rx}" ry="${ry}" transform="rotate(${turn} ${x} ${-y})"/>`;
  const hills = [1, 2, 3, 4, 5].map((n) => `<ellipse cx="-22" cy="13.5" rx="${n * 1.7}" ry="${n * 1.15}" transform="rotate(-24 -22 13.5)"/>`).join("");
  const river = draw(curve(RIVER));
  return `
    <g class="woods">${WOODS.map(wood).join("")}</g>
    <g class="hills">${hills}</g>
    <path class="river" d="${river}"/><path class="river-light" d="${river}"/>
    <ellipse class="lake" cx="8.2" cy="9.4" rx="2.5" ry="1.25" transform="rotate(18 8.2 9.4)"/>
    <path class="streets" d="${TOWNS.map(streets).join("")}"/>
    <path class="road-edge" d="${roads}"/><path class="road" d="${roads}"/>`;
};

export class DistrictMap {
  constructor(svg, { onPick }) {
    this.svg = svg;
    svg.innerHTML = `
      <g data-world>${world()}
        <g data-ring><circle class="ring-fill" r="20"/><circle class="ring" r="20"/></g>
        <path class="route-edge" data-route/><path class="route" data-route/>
      </g>
      <g data-pins></g>`;
    this.worldLayer = svg.querySelector("[data-world]");
    this.ring = svg.querySelector("[data-ring]");
    this.pinLayer = svg.querySelector("[data-pins]");
    this.routes = svg.querySelectorAll("[data-route]");
    this.camera = { x: 0, y: 0, scale: 18 };
    this.pins = [];
    svg.addEventListener("click", (event) => {
      const id = event.target.closest("[data-clinic]")?.dataset.clinic;
      if (id) onPick(id);
    });
  }

  /** Shows the area, its 20 km limit and the clinics with their results. */
  show({ area, clinics }) {
    const [x, y] = [area.x / 1000, area.y / 1000];
    this.area = area;
    this.ring.setAttribute("transform", `translate(${x} ${-y})`);
    this.pins = [
      { x, y, html: `<circle class="you-halo" r="19"/><circle class="you" r="8.5"/>` },
      ...clinics.map((clinic) => ({ x: clinic.x / 1000, y: clinic.y / 1000, html: clinicPin(clinic) })),
      { x, y: y + 20, html: `<text class="ring-label" y="-9" text-anchor="middle">20 km limit</text>` },
    ];
    this.pinLayer.innerHTML = this.pins.map((pin) => `<g>${pin.html}</g>`).join("");
    this.#moveTo(x, y);
  }

  /** Draws the drive to one clinic, or clears it. */
  route(clinicId, tone = "good") {
    const points = clinicId && routePoints(this.area?.id, clinicId);
    for (const path of this.routes) {
      path.setAttribute("d", points ? draw(points) : "");
      path.dataset.tone = tone;
    }
    for (const pin of this.pinLayer.querySelectorAll("[data-clinic]")) {
      pin.classList.toggle("on", pin.dataset.clinic === clinicId);
    }
  }

  /** The part of the screen that the glass panel leaves free. */
  setFreeSpace(rect) {
    this.free = rect;
    if (this.area) this.#moveTo(this.area.x / 1000, this.area.y / 1000, true);
  }

  #moveTo(x, y, now = false) {
    const free = this.free ?? { x: 0, y: 0, width: innerWidth, height: innerHeight };
    const scale = Math.max((Math.min(free.width, free.height) * 0.45) / 20, 6);
    const to = { x: free.x + free.width / 2 - x * scale, y: free.y + free.height / 2 + y * scale, scale };
    const from = { ...this.camera };
    cancelAnimationFrame(this.frame);
    if (now || !this.placed || matchMedia("(prefers-reduced-motion: reduce)").matches) {
      this.placed = true;
      return this.#place(to);
    }
    const started = performance.now();
    const tick = (time) => {
      const t = Math.min(Math.max((time - started) / 900, 0), 1);
      const eased = 1 - (1 - t) ** 4;
      this.#place(Object.fromEntries(Object.keys(to).map((key) => [key, from[key] + (to[key] - from[key]) * eased])));
      if (t < 1) this.frame = requestAnimationFrame(tick);
    };
    this.#place(from);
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
  const time = slotStart ? clockText(slotStart) : "";
  const label = time ? `<text class="pin-time" x="${labelLeft ? -23 : 23}" y="5" text-anchor="${labelLeft ? "end" : "start"}">${time}</text>` : "";
  return `<g class="pin" data-clinic="${esc(id)}" data-tone="${esc(tone)}"><circle class="pin-hit" r="24"/><circle class="pin-dot" r="16"/><text class="pin-letter" y="5.5" text-anchor="middle">${esc(id)}</text>${label}</g>`;
}

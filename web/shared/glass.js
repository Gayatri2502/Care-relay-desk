/**
 * Liquid glass. CSS gives every .glass element its blur, tint and bright rim. This module
 * adds the lens: near the edge, the glass bends what is behind it.
 *
 * How it works: an SVG displacement filter moves each pixel by an amount read from a
 * picture. Red holds the sideways shift and green the vertical shift; mid-grey means "do
 * not move". We draw that picture to match each element's size and corner radius.
 *
 * Only Chromium browsers accept an SVG filter in backdrop-filter. Others keep the CSS
 * glass, which is complete without the lens.
 */
const SVG = "http://www.w3.org/2000/svg";
const BEZEL = 26; // width of the curved edge, in px
const BEND = 34; // furthest shift at the very edge, in px

const canBend = () =>
  Boolean(navigator.userAgentData?.brands?.some((b) => b.brand === "Chromium"))
  && !matchMedia("(prefers-reduced-transparency: reduce)").matches;

/** Draws the shift picture for a rounded rectangle. */
function lensPicture(width, height, radius) {
  // Large panels use a half-size picture. The browser smooths it when it scales it up.
  const step = width * height > 120_000 ? 2 : 1;
  const w = Math.ceil(width / step);
  const h = Math.ceil(height / step);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const context = canvas.getContext("2d");
  const image = context.createImageData(w, h);
  const bezel = Math.min(BEZEL, width / 2, height / 2);
  const r = Math.min(radius, width / 2, height / 2);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // Position from the centre, then distance to the nearest edge.
      const px = (x + 0.5) * step - width / 2;
      const py = (y + 0.5) * step - height / 2;
      const qx = Math.abs(px) - (width / 2 - r);
      const qy = Math.abs(py) - (height / 2 - r);
      const inside = -(Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r);
      let dx = 0;
      let dy = 0;
      if (inside < bezel) {
        // A circular profile: steep at the rim, flat where the bezel ends.
        const t = 1 - Math.max(inside, 0) / bezel;
        const amount = 1 - Math.sqrt(1 - t * t);
        const corner = qx > 0 && qy > 0;
        let nx = corner ? qx : Number(qx > qy);
        let ny = corner ? qy : Number(qx <= qy);
        const length = Math.hypot(nx, ny) || 1;
        nx = (nx / length) * Math.sign(px);
        ny = (ny / length) * Math.sign(py);
        dx = -nx * amount;
        dy = -ny * amount;
      }
      const i = (y * w + x) * 4;
      image.data[i] = 128 + dx * 127;
      image.data[i + 1] = 128 + dy * 127;
      image.data[i + 2] = 128;
      image.data[i + 3] = 255;
    }
  }
  context.putImageData(image, 0, 0);
  return canvas.toDataURL();
}

function make(tag, attributes) {
  const el = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes)) el.setAttribute(name, value);
  return el;
}

class Lens {
  static count = 0;

  constructor(element, defs) {
    this.element = element;
    this.id = `lens-${++Lens.count}`;
    this.filter = make("filter", {
      id: this.id, x: 0, y: 0, filterUnits: "userSpaceOnUse",
      primitiveUnits: "userSpaceOnUse", "color-interpolation-filters": "sRGB",
    });
    this.image = make("feImage", { x: 0, y: 0, preserveAspectRatio: "none", result: "shift" });
    this.filter.append(this.image, make("feDisplacementMap", {
      in: "SourceGraphic", in2: "shift", scale: BEND * 2, xChannelSelector: "R", yChannelSelector: "G",
    }));
    defs.append(this.filter);
  }

  matchSize() {
    const width = this.element.offsetWidth;
    const height = this.element.offsetHeight;
    if (!width || !height || (width === this.width && height === this.height)) return;
    this.width = width;
    this.height = height;
    for (const el of [this.filter, this.image]) {
      el.setAttribute("width", width);
      el.setAttribute("height", height);
    }
    const radius = parseFloat(getComputedStyle(this.element).borderTopLeftRadius) || 0;
    this.image.setAttribute("href", lensPicture(width, height, radius));
    this.element.style.setProperty("--lens", `url(#${this.id})`);
  }
}

/** Adds the lens to every [data-lens] element on the page. */
export function startGlass() {
  if (!canBend()) return;
  const svg = make("svg", { width: 0, height: 0, "aria-hidden": "true", style: "position:absolute" });
  const defs = make("defs", {});
  svg.append(defs);
  document.body.append(svg);
  const lenses = [];
  let timer = 0;
  const observer = new ResizeObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(() => { for (const lens of lenses) lens.matchSize(); }, 80);
  });
  for (const element of document.querySelectorAll("[data-lens]")) {
    lenses.push(new Lens(element, defs));
    observer.observe(element);
  }
}

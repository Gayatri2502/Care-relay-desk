/**
 * The map for any PIN code in India, in the same colours as the map of Satara. OpenStreetMap
 * tiles come from OpenFreeMap, which needs no key. Without them, the pins still show.
 */
import { Map as MapView, setWorkerUrl } from "../lib/maplibre/maplibre-gl.mjs";

setWorkerUrl(new URL("../lib/maplibre/maplibre-gl-worker.mjs", import.meta.url).href);

const TILES = "https://tiles.openfreemap.org";
const REGULAR = ["Noto Sans Regular"];
const BOLD = ["Noto Sans Bold"];
const ON = ["boolean", ["feature-state", "on"], false];
const nameOf = ["coalesce", ["get", "name:en"], ["get", "name:latin"], ["get", "name"]];
const collection = (features) => ({ type: "FeatureCollection", features });

/** The page's own colours, worked out for the light or the dark theme. */
export function readColours() {
  const probe = document.createElement("i");
  // With "reduce motion", the page gives everything a very short transition, and a colour read in it is still the old one.
  probe.style.setProperty("transition", "none", "important");
  document.body.append(probe);
  const read = (name) => { probe.style.color = `var(${name})`; return getComputedStyle(probe).color; };
  const colours = Object.fromEntries(["land", "wood", "water", "road", "road-main", "road-edge", "accent", "ink", "ink-2", "solid"].map((name) => [name, read(`--${name}`)]));
  probe.remove();
  return colours;
}

const road = (id, classes, color, widths) => ({
  id, type: "line", source: "osm", "source-layer": "transportation",
  filter: ["match", ["get", "class"], classes, true, false],
  layout: { "line-cap": "round", "line-join": "round" },
  paint: { "line-color": color, "line-width": ["interpolate", ["exponential", 1.4], ["zoom"], ...widths] },
});

function styleFor(c) {
  const major = ["primary", "secondary", "tertiary"];
  const label = { "text-color": c["ink-2"], "text-halo-color": c.land, "text-halo-width": 2 };
  return {
    version: 8,
    glyphs: `${TILES}/fonts/{fontstack}/{range}.pbf`,
    sources: {
      osm: { type: "vector", url: `${TILES}/planet` },
      area: { type: "geojson", data: collection([]) },
      hospitals: { type: "geojson", data: collection([]), promoteId: "id" },
      middle: { type: "geojson", data: collection([]) },
    },
    layers: [
      { id: "land", type: "background", paint: { "background-color": c.land } },
      { id: "wood", type: "fill", source: "osm", "source-layer": "landcover", filter: ["==", ["get", "class"], "wood"], paint: { "fill-color": c.wood } },
      { id: "park", type: "fill", source: "osm", "source-layer": "park", paint: { "fill-color": c.wood, "fill-opacity": 0.6 } },
      { id: "water", type: "fill", source: "osm", "source-layer": "water", paint: { "fill-color": c.water } },
      { id: "river", type: "line", source: "osm", "source-layer": "waterway", paint: { "line-color": c.water, "line-width": ["interpolate", ["linear"], ["zoom"], 8, 1, 14, 4] } },
      { ...road("lane", ["minor", "service"], c.road, [11, 0.4, 14, 3, 18, 14]), minzoom: 11 },
      road("major-edge", major, c["road-edge"], [7, 1, 12, 4.6, 18, 26]),
      road("major", major, c.road, [7, 0.6, 12, 3, 18, 22]),
      road("highway-edge", ["motorway", "trunk"], c["road-edge"], [5, 1.6, 12, 7, 18, 32]),
      road("highway", ["motorway", "trunk"], c["road-main"], [5, 1, 12, 5, 18, 28]),
      { id: "area", type: "fill", source: "area", paint: { "fill-color": c.accent, "fill-opacity": 0.07 } },
      { id: "area-edge", type: "line", source: "area", paint: { "line-color": c.accent, "line-width": 2, "line-dasharray": [1, 2.4] } },
      {
        id: "town", type: "symbol", source: "osm", "source-layer": "place",
        filter: ["match", ["get", "class"], ["city", "town", "village", "suburb"], true, false],
        layout: { "text-field": nameOf, "text-font": BOLD, "text-size": ["match", ["get", "class"], "city", 15, "town", 14, 12], "text-max-width": 8 }, paint: label,
      },
      {
        id: "hospital-hit", type: "circle", source: "hospitals", paint: { "circle-radius": 16, "circle-opacity": 0 },
      },
      {
        id: "hospital", type: "circle", source: "hospitals",
        paint: {
          "circle-color": c.accent, "circle-stroke-color": c.solid, "circle-stroke-width": 2,
          "circle-radius": ["interpolate", ["linear"], ["zoom"], 9, ["case", ON, 10, 4], 13, ["case", ON, 12, 8]],
        },
      },
      {
        id: "hospital-name", type: "symbol", source: "hospitals", minzoom: 10.5,
        layout: { "text-field": ["get", "name"], "text-font": REGULAR, "text-size": 13, "text-anchor": "top", "text-offset": [0, 0.8], "text-max-width": 9, "symbol-sort-key": ["get", "order"], "text-optional": true },
        paint: { ...label, "text-color": c.ink },
      },
      {
        id: "hospital-marked", type: "symbol", source: "hospitals", filter: ["==", ["get", "id"], ""],
        layout: { "text-field": ["get", "name"], "text-font": BOLD, "text-size": 14, "text-anchor": "bottom", "text-offset": [0, -1], "text-max-width": 12, "text-allow-overlap": true, "text-ignore-placement": true },
        paint: { "text-color": c.ink, "text-halo-color": c.land, "text-halo-width": 3 },
      },
      { id: "middle-halo", type: "circle", source: "middle", paint: { "circle-radius": 18, "circle-color": c.accent, "circle-opacity": 0.2 } },
      { id: "middle", type: "circle", source: "middle", paint: { "circle-radius": 7, "circle-color": c.accent, "circle-stroke-color": "#fff", "circle-stroke-width": 3 } },
    ],
  };
}

export class IndiaMap {
  /** False when the browser cannot draw it: 3D graphics are switched off, or blocked. */
  static possible() {
    const probe = document.createElement("canvas");
    return Boolean(probe.getContext("webgl2") ?? probe.getContext("webgl"));
  }

  /** onTiles(true or false): the streets came, or the map service did not answer. */
  constructor(container, { onPick, onPoint = () => {}, onTiles = () => {} }) {
    this.view = new MapView({
      container, style: styleFor(readColours()), center: [79, 22], zoom: 4, minZoom: 3.5, maxZoom: 17,
      attributionControl: false, dragRotate: false, pitchWithRotate: false, touchPitch: false, keyboard: false,
    });
    let said = null;
    const tell = (well) => { if (well !== said) onTiles(said = well); };
    this.again = () => { said = null; this.#repaint(); };
    this.view.touchZoomRotate.disableRotation();
    this.view.getCanvas().tabIndex = -1; // The panel lists the same places, and the zoom buttons work by keyboard.
    this.view.getCanvas().removeAttribute("aria-label");
    this.view.getCanvas().removeAttribute("role");
    this.view.on("error", (event) => { if (event.error?.message?.startsWith("layers[")) console.error(event.error); else if (event.sourceId === "osm") tell(false); }); // The pins still show without the streets.
    this.view.on("sourcedata", ({ sourceId, tile }) => { if (sourceId === "osm" && tile?.state === "loaded") tell(true); });
    this.view.on("click", (event) => {
      const [hit] = this.ready ? this.view.queryRenderedFeatures(event.point, { layers: ["hospital-hit"] }) : [];
      if (hit) onPick(hit.id ?? hit.properties.id);
      else onPoint({ lat: event.lngLat.lat, lon: event.lngLat.lng });
    });
    this.view.on("mouseenter", "hospital-hit", () => { this.view.getCanvas().style.cursor = "pointer"; });
    this.view.on("mouseleave", "hospital-hit", () => { this.view.getCanvas().style.cursor = ""; });
    this.view.on("style.load", () => { this.ready = true; this.#fill(); });
    const repaint = () => this.#repaint();
    new MutationObserver(repaint).observe(document.documentElement, { attributeFilter: ["data-theme"] });
    matchMedia("(prefers-color-scheme: dark)").addEventListener("change", repaint);
  }

  #repaint() { this.ready = false; this.view.setStyle(styleFor(readColours()), { diff: false }); }

  /** Shows a PIN code's area and the hospitals around it. */
  show({ place, hospitals }) {
    const moved = place.pin !== this.place?.pin;
    this.place = place;
    this.hospitals = hospitals;
    this.marked = null;
    this.#fill();
    if (moved) this.#look();
  }

  #fill() {
    if (!this.ready || !this.place) return;
    const point = ({ lon, lat }) => ({ type: "Point", coordinates: [lon, lat] });
    const set = (name, features) => this.view.getSource(name).setData(collection(features));
    set("area", [{ type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [this.place.outline] } }]);
    set("middle", [{ type: "Feature", properties: {}, geometry: point(this.place) }]);
    set("hospitals", this.hospitals.map((hospital, order) => ({ type: "Feature", properties: { id: hospital.id, name: hospital.name, order }, geometry: point(hospital) })));
    this.mark(this.marked);
  }

  mark(id) {
    if (!this.ready) { this.marked = id; return; }
    if (this.marked) this.view.setFeatureState({ source: "hospitals", id: this.marked }, { on: false });
    this.marked = id;
    if (id) this.view.setFeatureState({ source: "hospitals", id }, { on: true });
    this.view.setFilter("hospital-marked", ["==", ["get", "id"], id ?? ""]);
    this.view.setFilter("hospital-name", ["!=", ["get", "id"], id ?? ""]);
  }

  /** Moves the map only when a marked hospital is out of sight. */
  bringIntoView({ lon, lat }) {
    const { x, y } = this.view.project([lon, lat]);
    const { x: left, y: top, width, height } = this.free;
    if (x < left + 30 || y < top + 30 || x > left + width - 30 || y > top + height - 30) this.#move({ center: [lon, lat], padding: this.#padding(20) });
  }

  zoomBy(step) { this.#move({ zoom: this.view.getZoom() + step }); }

  setFreeSpace(free) {
    this.free = free;
    this.view.resize();
    if (this.place) this.#look();
  }

  #padding(space) {
    const { x, y, width, height } = this.free;
    return { left: x + space, top: y + space, right: Math.max(innerWidth - x - width, 0) + space, bottom: Math.max(innerHeight - y - height, 0) + space };
  }

  /** Fits the PIN code's area and its nearest hospitals into the part that the glass leaves free. */
  #look() {
    const near = this.hospitals.slice().sort((a, b) => a.km - b.km).slice(0, 8);
    const points = [[this.place.lon, this.place.lat], ...near.map(({ lon, lat }) => [lon, lat])];
    const [xs, ys] = [points.map(([x]) => x), points.map(([, y]) => y)];
    const camera = this.view.cameraForBounds([[Math.min(...xs), Math.min(...ys)], [Math.max(...xs), Math.max(...ys)]], { padding: this.#padding(46), maxZoom: 13.5 });
    if (camera) this.#move({ ...camera, padding: { left: 0, top: 0, right: 0, bottom: 0 } });
  }

  #move(to) {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) this.view.jumpTo(to);
    else this.view.easeTo({ ...to, duration: 700 });
  }
}

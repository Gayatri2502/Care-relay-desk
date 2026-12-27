/**
 * PIN codes and hospitals of all India, read from the small files in data/india/. Only the
 * files around one PIN code are read, so no server learns which hospital a visitor looks at.
 */
import { DEPARTMENTS, departmentName } from "../../shared/departments.js";

const DEGREE_KM = 111.32;
const RADII_KM = [20, 50, 100];
const readFile = (name) => fetch(new URL(`../data/india/${name}`, import.meta.url)).then((response) => {
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`The India data answered ${response.status}`);
  return response.json();
});

/** Kilometres in a straight line. Exact enough below 200 km. */
export function kmBetween(a, b) {
  const east = (a.lon - b.lon) * Math.cos(((a.lat + b.lat) / 2) * (Math.PI / 180));
  return Math.hypot(east, a.lat - b.lat) * DEGREE_KM;
}

/** The outline is kept as steps of 0.0001 degree. Gives [lon, lat] pairs. */
function outline(steps) {
  let x = 0;
  let y = 0;
  const points = [];
  for (let i = 0; i < steps.length; i += 2) points.push([(x += steps[i]) / 1e4, (y += steps[i + 1]) / 1e4]);
  return points;
}

/** 2 for a hospital that names this type of doctor, 1 for a general one, 0 for another kind. */
function fit(hospital, department) {
  if (!department) return 1;
  if (hospital.departments.includes(department)) return 2;
  return !hospital.departments.length || hospital.departments.includes("general") ? 1 : 0;
}

export class India {
  constructor(read = readFile) {
    this.read = read;
    this.files = new Map();
  }

  /** Reads a file once. A failed read can be tried again. */
  #file(name) {
    if (!this.files.has(name)) {
      this.files.set(name, this.read(name).catch((error) => { this.files.delete(name); throw error; }));
    }
    return this.files.get(name);
  }

  about() { return this.#file("about.json"); }

  /** Where a PIN code is, or null when India has no such code. */
  async place(pin) {
    if (!/^[1-9]\d{5}$/.test(pin)) return null;
    const found = (await this.#file(`pins/${pin.slice(0, 2)}.json`))?.[pin];
    if (!found) return null;
    const [lat, lon, office, district, state, steps] = found;
    return { pin, lat, lon, office, district, state, outline: outline(steps) };
  }

  /**
   * Hospitals around a place. Looks 20 km around, and further when there are fewer than three.
   * With a department, hospitals that name it come first and other specialists are left out.
   */
  async hospitals(place, department = "") {
    const { squares } = await this.about();
    for (const radius of RADII_KM) {
      const reach = radius / DEGREE_KM;
      const across = reach / Math.cos((place.lat * Math.PI) / 180);
      const names = squares.filter((name) => {
        const [lat, lon] = name.split("_").map(Number);
        return lat <= place.lat + reach && lat + 1 >= place.lat - reach && lon <= place.lon + across && lon + 1 >= place.lon - across;
      });
      const found = (await Promise.all(names.map((name) => this.#file(`hospitals/${name}.json`)))).flat()
        .map(([id, name, lat, lon, departments, phone, emergency]) => ({ id, name, lat, lon, departments, phone, emergency: Boolean(emergency), km: kmBetween(place, { lat, lon }) }))
        .filter((hospital) => hospital.km <= radius)
        .map((hospital) => ({ ...hospital, fit: fit(hospital, department) }))
        .filter((hospital) => hospital.fit)
        .sort((a, b) => b.fit - a.fit || a.km - b.km);
      if (found.length >= 3 || radius === RADII_KM.at(-1)) return { radius, hospitals: found };
    }
    return null;
  }
}

/** One honest sentence on why a hospital is in the list. */
export function whyListed(hospital, department) {
  if (!department || department === "general") return "";
  return hospital.fit === 2
    ? `Its name or map entry matches: ${departmentName(department).toLowerCase()}.`
    : `Please ask if they have this: ${departmentName(department).toLowerCase()}.`;
}

export { DEPARTMENTS, departmentName };

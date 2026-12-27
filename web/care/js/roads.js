/**
 * Distances and drive times from any exact point near the clinics, worked out in this page from
 * the actual roads (data/roads.json, OpenStreetMap). The point is not sent anywhere for this.
 *
 * Positions are metres east (x) and north (y) of the middle of Satara. The speeds are plain and
 * low, with no traffic: a late answer is worse than a long one.
 */
const OFF_ROAD_M_PER_S = 200 / 60; // From the exact spot to the road, slowly.
const NO_ROAD_M = 1000; // Farther from a known road than this, the drive is unknown.

export class Roads {
  constructor(data) {
    this.middle = data.middle;
    this.areaM = data.area_m;
    this.places = data.places.map(([name, x, y]) => ({ name, x, y }));
    this.mapDate = data.map_date;
    const sum = (steps) => { let at = 0; return Float64Array.from(steps, (step) => (at += step)); };
    this.x = sum(data.x);
    this.y = sum(data.y);
    this.stretches = data.stretches.map(([from, to, metres, seconds, oneWay, ...moves]) => ({ from, to, metres, seconds, oneWay: Boolean(oneWay), moves }));
    this.exits = Array.from(this.x, () => []);
    this.stretches.forEach((stretch, i) => {
      this.exits[stretch.from].push(i);
      if (!stretch.oneWay) this.exits[stretch.to].push(i);
    });
  }

  fromLatLon({ lat, lon }) {
    const { middle } = this;
    return { x: (lon - middle.lon) * middle.metres_per_lon, y: (lat - middle.lat) * middle.metres_per_lat };
  }

  toLatLon({ x, y }) {
    const { middle } = this;
    return { lat: middle.lat + y / middle.metres_per_lat, lon: middle.lon + x / middle.metres_per_lon };
  }

  /** The nearest named town or village, for a place that has no name of its own. */
  nameOf(point) {
    const near = this.places.reduce((a, b) => (Math.hypot(b.x - point.x, b.y - point.y) < Math.hypot(a.x - point.x, a.y - point.y) ? b : a));
    const km = Math.hypot(near.x - point.x, near.y - point.y) / 1000;
    return km < 1 ? near.name : `${km.toFixed(1)} km from ${near.name}`;
  }

  /** A named town or village, however the visitor writes it. */
  find(text) {
    const plain = (words) => words.toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
    const wanted = ` ${plain(text)} `;
    // The longest name wins, so "Karandi Medha" is not taken for "Medha".
    return this.places.filter(({ name }) => wanted.includes(` ${plain(name)} `)).sort((a, b) => b.name.length - a.name.length)[0] ?? null;
  }

  /** The nearest point on a road. */
  toRoad(point) {
    const [x, y] = this.#nearest(point).spot;
    return { x, y };
  }

  /** The points of a stretch, from its first corner to its last. */
  #line(stretch) {
    let x = this.x[stretch.from];
    let y = this.y[stretch.from];
    const line = [[x, y]];
    for (let i = 0; i < stretch.moves.length; i += 2) line.push([x += stretch.moves[i], y += stretch.moves[i + 1]]);
    line.push([this.x[stretch.to], this.y[stretch.to]]);
    return line;
  }

  /** The nearest spot on a road: which stretch, how far along it (0 to 1), and how far away. */
  #nearest(point) {
    let best = { gap: Infinity };
    this.stretches.forEach((stretch, index) => {
      // Skip a stretch that lies too far away to be the nearest.
      if (Math.min(Math.hypot(this.x[stretch.from] - point.x, this.y[stretch.from] - point.y), Math.hypot(this.x[stretch.to] - point.x, this.y[stretch.to] - point.y)) - stretch.metres > best.gap) return;
      const line = this.#line(stretch);
      let before = 0;
      for (let i = 1; i < line.length; i += 1) {
        const [ax, ay] = line[i - 1];
        const [dx, dy] = [line[i][0] - ax, line[i][1] - ay];
        const long = Math.hypot(dx, dy);
        const t = long ? Math.min(Math.max(((point.x - ax) * dx + (point.y - ay) * dy) / long ** 2, 0), 1) : 0;
        const spot = [ax + dx * t, ay + dy * t];
        const gap = Math.hypot(spot[0] - point.x, spot[1] - point.y);
        if (gap < best.gap) best = { gap, index, spot, bend: i, along: before + long * t };
        before += long;
      }
      if (best.index === index) best.share = before ? Math.min(best.along / before, 1) : 0;
    });
    return best;
  }

  /**
   * The quickest drive from one exact point to each target { id, x, y }. Returns a Map from id to
   * { minutes, metres, route }, where route is a line for the map. A target that no known road
   * reaches has no entry.
   */
  drives(point, targets) {
    const found = new Map();
    const start = this.#nearest(point);
    if (!(start.gap <= NO_ROAD_M)) return found;
    const ends = targets.map((target) => ({ target, at: this.#nearest(target) })).filter(({ at }) => at.gap <= 400);

    const seconds = new Float64Array(this.x.length).fill(Infinity);
    const cameBy = new Int32Array(this.x.length).fill(-1);
    const queue = new Queue();
    const reach = (corner, time, by) => {
      if (time >= seconds[corner]) return;
      seconds[corner] = time;
      cameBy[corner] = by;
      queue.add(time, corner);
    };
    const first = this.stretches[start.index];
    reach(first.to, first.seconds * (1 - start.share), -1);
    if (!first.oneWay) reach(first.from, first.seconds * start.share, -1);
    for (let next = queue.take(); next; next = queue.take()) {
      const [time, corner] = next;
      if (time > seconds[corner]) continue;
      for (const index of this.exits[corner]) {
        const stretch = this.stretches[index];
        reach(stretch.from === corner ? stretch.to : stretch.from, time + stretch.seconds, index);
      }
    }

    for (const { target, at } of ends) {
      const last = this.stretches[at.index];
      const ways = [{ corner: last.from, time: seconds[last.from] + last.seconds * at.share, share: at.share }];
      if (!last.oneWay) ways.push({ corner: last.to, time: seconds[last.to] + last.seconds * (1 - at.share), share: 1 - at.share });
      // Both on the same stretch: straight along it.
      const along = at.share - start.share;
      if (at.index === start.index && (along >= 0 || !last.oneWay)) ways.push({ corner: null, time: last.seconds * Math.abs(along), share: Math.abs(along) });
      const way = ways.reduce((a, b) => (b.time < a.time ? b : a));
      if (!Number.isFinite(way.time)) continue;
      found.set(target.id, this.#describe({ way, start, at, last, cameBy }));
    }
    return found;
  }

  /**
   * The same for providers { id, lat, lon } that may stand a little away from a road. The way from
   * the road to their door is added, slowly.
   */
  drivesTo(point, providers) {
    const doors = new Map();
    const targets = [];
    for (const { id, lat, lon } of providers) {
      const door = this.fromLatLon({ lat, lon });
      if (Math.hypot(door.x - point.x, door.y - point.y) > 2 * this.areaM) continue;
      const road = this.toRoad(door);
      const gap = Math.hypot(road.x - door.x, road.y - door.y);
      if (gap > 2 * NO_ROAD_M) continue;
      doors.set(id, gap);
      targets.push({ id, ...road });
    }
    const found = this.drives(point, targets);
    for (const [id, drive] of found) found.set(id, { ...drive, metres: drive.metres + doors.get(id), minutes: drive.minutes + Math.round(doors.get(id) / OFF_ROAD_M_PER_S / 60) });
    return found;
  }

  #describe({ way, start, at, last, cameBy }) {
    let metres = last.metres * way.share + start.gap + at.gap;
    const line = [at.spot];
    const pieces = this.#line(last);
    let { corner } = way;
    if (corner === null) {
      line.push(...(at.along > start.along ? pieces.slice(start.bend, at.bend).reverse() : pieces.slice(at.bend, start.bend)));
    } else {
      line.push(...(corner === last.from ? pieces.slice(0, at.bend).reverse() : pieces.slice(at.bend)));
      for (let index = cameBy[corner]; index >= 0; index = cameBy[corner]) {
        const stretch = this.stretches[index];
        const points = this.#line(stretch);
        line.push(...(stretch.to === corner ? points.reverse() : points).slice(1));
        metres += stretch.metres;
        corner = stretch.to === corner ? stretch.from : stretch.to;
      }
      const first = this.stretches[start.index];
      const points = this.#line(first);
      metres += first.metres * (corner === first.to ? 1 - start.share : start.share);
      line.push(...(corner === first.to ? points.slice(start.bend).reverse() : points.slice(0, start.bend)));
    }
    line.push(start.spot);
    line.reverse();
    return {
      minutes: Math.max(1, Math.ceil(way.time / 60 + (start.gap + at.gap) / OFF_ROAD_M_PER_S / 60)),
      metres: Math.round(metres),
      route: `M${line.map(([x, y]) => `${(x / 1000).toFixed(3)} ${(-y / 1000).toFixed(3)}`).join("L")}`,
    };
  }
}

/** A small binary heap: the shortest time comes out first. */
class Queue {
  #items = [];

  add(time, corner) {
    const items = this.#items;
    let at = items.length;
    items.push([time, corner]);
    while (at > 0) {
      const up = (at - 1) >> 1;
      if (items[up][0] <= items[at][0]) break;
      [items[up], items[at]] = [items[at], items[up]];
      at = up;
    }
  }

  take() {
    const items = this.#items;
    const first = items[0];
    const last = items.pop();
    if (items.length) {
      items[0] = last;
      for (let at = 0; ;) {
        const [left, right] = [2 * at + 1, 2 * at + 2];
        let least = at;
        if (left < items.length && items[left][0] < items[least][0]) least = left;
        if (right < items.length && items[right][0] < items[least][0]) least = right;
        if (least === at) break;
        [items[least], items[at]] = [items[at], items[least]];
        at = least;
      }
    }
    return first;
  }
}

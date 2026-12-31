/**
 * Where a scan centre keeps other hospitals' locked copies. It only ever holds text that nobody
 * here can read, for two days.
 *
 *   BLOB_STORE_ID or BLOB_READ_WRITE_TOKEN   Vercel sets one of them when a private Blob store is
 *                                            connected to the centre's project. Without a store, the
 *                                            centre keeps no copies and says so
 */
export const KEEP = 48 * 60 * 60_000;
const FOLDER = "copies/";
const DAY = 24 * 60 * 60_000;
const MOST_A_DAY = 60; // For each running server. The free plan has about 1000 copies a month, and locks the store for 30 days after that.

export class BlobStore {
  #blob = import("@vercel/blob"); // Only a centre with a store loads it.

  #newest = [];
  /** False when today's copies are used up. */
  room(now) {
    this.#newest = this.#newest.filter((at) => at > now - DAY);
    if (this.#newest.length >= MOST_A_DAY) return false;
    this.#newest.push(now);
    return true;
  }
  async put(id, copy) {
    const { put } = await this.#blob;
    await put(FOLDER + id, JSON.stringify(copy), { access: "private", addRandomSuffix: false, allowOverwrite: true, contentType: "application/json", ttlDays: 2 }); // Vercel deletes it by itself.
  }
  async get(id) {
    const { get } = await this.#blob;
    const found = await get(FOLDER + id, { access: "private", useCache: false });
    return found?.stream ? new Response(found.stream).json() : null;
  }
  async delete(id) { await (await this.#blob).del(FOLDER + id); }
}

/** For your own computer and the tests. It forgets everything when the server stops. */
export class MemoryStore {
  copies = new Map();
  room() { return true; }
  async put(id, copy) { this.copies.set(id, copy); }
  async get(id) { return this.copies.get(id) ?? null; }
  async delete(id) { this.copies.delete(id); }
}

let blob = null;
export const storeOf = (env) => env.COPY_STORE ?? (env.BLOB_STORE_ID || env.BLOB_READ_WRITE_TOKEN ? (blob ??= new BlobStore()) : null);

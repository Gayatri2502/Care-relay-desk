import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { validateData } from "../vendor/agentify-website/runtime/actions.js";
import { shaped } from "../web/shared/results.js";

export const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
export const json = (path) => JSON.parse(read(path));

/** The road and hospital data as the page reads them. */
export const mapData = async (name) => json(`web/care/data/${name}.json`);

/** The PIN codes and hospitals of India, from the published files. */
export async function publishedIndia() {
  const { India } = await import("../web/care/js/india.js");
  return new India(async (name) => (existsSync(new URL(`../web/care/data/india/${name}`, import.meta.url)) ? json(`web/care/data/india/${name}`) : null));
}

/**
 * A page with the real server behind it, for one visitor. { page, visitor, enter }: enter("Kavya")
 * signs in that demo patient, or switches to her, with one press.
 */
export async function sitePage({ link = { home: "", host: "" }, load = mapData, patient = "Asha", visitor = null } = {}) {
  globalThis.document ??= { baseURI: "http://127.0.0.1:4173/" };
  const { browser } = await import("./care-server.mjs");
  const { Page } = await import("../web/care/js/page.js");
  visitor ??= browser();
  const network = visitor.network("patient");
  const india = await publishedIndia();
  let place = null;
  const call = async (action, body) => {
    const response = await visitor.call(`/api/patient?do=${action}`, body, { method: body ? "POST" : "GET" });
    return response.ok ? { ok: true, ...(await response.json()) } : { ok: false, reason: await response.text(), status: response.status };
  };
  const page = new Page(json("web/care/data/clinics.json"), link, load, { network, india, places: { read: () => place, write: (value) => { place = value; } } }, { call, india });
  await network.look();
  const enter = async (name) => {
    const answer = await page.care.demoIn(network.demo.find((item) => item.name.startsWith(name)).user);
    await page.placeReady;
    return answer;
  };
  if (patient) await enter(patient);
  return { page, visitor, enter };
}

const filled = (value) => (Array.isArray(value) ? value.map(filled) : value && typeof value === "object"
  ? Object.fromEntries(Object.entries(value).filter(([, item]) => item !== null && item !== undefined).map(([name, item]) => [name, filled(item)])) : value);

/**
 * Runs an action as the runtime does, and checks that its declared result format is complete: no
 * field may get lost, and the runtime's own checker accepts the result.
 */
export function runAction(action, args = {}) {
  const look = (result) => {
    const given = shaped(action.outputSchema, result);
    assert.deepEqual(given, filled(result), `${action.name} returns a field that its outputSchema does not name`);
    validateData(action.outputSchema, given, "result");
    return given;
  };
  const result = action.raw(args);
  return result instanceof Promise ? result.then(look) : look(result);
}

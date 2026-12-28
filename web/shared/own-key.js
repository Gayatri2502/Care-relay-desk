import { thinking } from "./thinking.js";

/**
 * Helps a visitor who saved their own AI key in the settings (?inspect=1). The official runtime then
 * calls their provider from this browser for every step, and it keeps doing so in a tab that is
 * open, even after the saved setup was deleted.
 *
 *   - At the limit of their key, or when it does not work, this website's own AI answers, and the
 *     page says so. Their key is never sent to this website's server: only the chat is, as for
 *     every other visitor.
 *   - One button goes back to the website's own AI, and a deleted key is really gone.
 *
 * tell(text) shows one line above the chat. ready is false when the site's server has no key.
 */
const REST = 60_000; // Providers count per minute.

export async function helpOwnKey(engine, { ready, tell, step = () => {}, host = globalThis }) {
  const { llm, manifest } = engine.top;
  if (llm.publisherFunded || llm.mock) return;
  const provider = new URL(llm.baseUrl, location.href);
  const site = ready && manifest.llm_router?.publisher_funded
    ? new llm.constructor({ baseUrl: manifest.llm_router.base_url, trace: engine.trace, publisherFunded: true }) : null;

  // The same address and the same key as before. Only the wish for less thinking is added.
  const fetchAny = host.fetch.bind(host);
  host.fetch = (input, init) => {
    if (input !== `${llm.baseUrl}/chat/completions` || typeof init?.body !== "string") return fetchAny(input, init);
    const body = JSON.parse(init.body);
    return fetchAny(input, { ...init, body: JSON.stringify({ ...body, ...thinking(provider.href, body.model) }) });
  };

  let restsUntil = 0;
  let why = "";
  const guard = (client) => {
    const ask = client.chat.bind(client);
    client.chat = async (request) => {
      if (!site) return ask(request);
      if (Date.now() >= restsUntil) {
        try {
          return await ask(request);
        } catch (error) {
          if (request.signal?.aborted) throw error;
          restsUntil = error.status === 429 ? Date.now() + REST : Infinity;
          why = error.status === 429 ? "has reached its limit" : `does not work${error.status ? ` (HTTP ${error.status})` : ""}`;
          console.warn(`The visitor's own AI key was not used: ${error.message}`);
        }
      }
      tell(`Your own AI key at ${provider.host} ${why}, so this website's own AI answers${restsUntil === Infinity ? "" : " for now"}.`);
      step(`Own key at ${provider.host} ${why}: the site's AI answers`);
      return site.chat(request);
    };
  };
  guard(llm);
  const compile = engine._compile.bind(engine);
  engine._compile = async (...given) => {
    const compiled = await compile(...given);
    guard(compiled.llm);
    return compiled;
  };

  const { loadByokStore, saveTabByokSetup, selectByokProfile } = await import("../runtime/byok.js");
  const root = document.querySelector("#agent-app");
  const inUse = root.querySelector("#ns-in-use");
  if (inUse && site) {
    const back = document.createElement("button");
    back.type = "button";
    back.className = "ghost";
    back.textContent = "Use this website's own AI";
    back.addEventListener("click", () => {
      saveTabByokSetup(null);
      selectByokProfile("");
      location.reload();
    });
    inUse.after(back);
  }
  // The runtime deletes the saved setup only. This tab would go on with its own copy of the key.
  root.querySelector("#ns-delete-profile")?.addEventListener("click", () => {
    if (loadByokStore().profiles.some(({ key }) => key === engine.byokKey)) return;
    saveTabByokSetup(null);
    location.reload();
  });
}

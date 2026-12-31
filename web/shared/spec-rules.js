/**
 * Rules of the "Minimum Viable Specification for a Worldwide Agentic Web" (MVP Profile 0.3) that
 * the official runtime leaves to the site. They are added from outside: the runtime's own files
 * stay as published. docs/spec-check.md lists every rule and where it is kept.
 */

/** Why a network must not run, or an empty list (3.1, "Parse and validate"). */
export function networkProblems(config, manifest = {}, frontMan = "") {
  const problems = [];
  const names = new Map();
  for (const { name } of config?.tools ?? []) names.set(name, (names.get(name) ?? 0) + 1);
  for (const [name, count] of names) if (count > 1) problems.push(`${count} agents are called "${name}"`);
  if (frontMan && !names.has(frontMan)) problems.push(`the front agent "${frontMan}" is not in the network`);
  // Code from a site runs only when its manifest declares it (2.2 and 5, "Optional peer code").
  const coded = (config?.tools ?? []).filter((item) => item.class && !item.toolbox).map((item) => item.name);
  if (coded.length && !manifest.coded_tools?.bundle) problems.push(`"${coded[0]}" needs code that the site does not declare`);
  return problems;
}

/**
 * Adds the rules to a running engine:
 *   - a network of another site is checked before any of its agents runs
 *   - a redirect away from a site that the visitor agreed to fails (5, "Explicit destinations")
 *   - every write asks the visitor first and shows the destination and the arguments (3.1)
 */
export function keepSpecRules(engine, { host = globalThis } = {}) {
  const check = (network, manifest, entry) => {
    const problems = networkProblems(network.config, manifest, entry?.front_man);
    if (problems.length) throw new Error(`The network "${network.name}" cannot run: ${problems.join(", ")}.`);
  };
  check(engine.top.network, engine.top.manifest, engine.top.manifest.networks[0]);

  const compile = engine._compile.bind(engine);
  engine._compile = async (base, manifest, entry, ...more) => {
    const compiled = await compile(base, manifest, entry, ...more);
    check(compiled.network, manifest, entry);
    return compiled;
  };

  const partners = new Set((engine.top.manifest.allowed_peers ?? []).map((address) => new URL(address).origin));
  const fetchAny = host.fetch.bind(host);
  host.fetch = (input, init) => {
    const { origin } = new URL(input instanceof Request ? input.url : input, engine.top.base);
    return fetchAny(input, partners.has(origin) ? { ...init, redirect: "error" } : init);
  };

  let turn = null; // The time that a question is open is the visitor's, not the agents'.
  const makeContext = engine._makeCtx.bind(engine);
  engine._makeCtx = (options) => {
    if (options.isTop) turn = options.composition;
    return makeContext(options);
  };
  const { actions } = engine;
  const execute = actions.execute.bind(actions);
  const here = new URL(engine.top.base).origin;
  actions.execute = (plan, confirm, id) => execute(plan, (items) => {
    const writes = items.every((item) => item.origin === here) && items.some((item) => item.effect === "write") && !items.some((item) => item.effect === "irreversible");
    return writes && confirm !== engine.onActionConfirm ? engine.askVisitor(() => engine.onActionConfirm(items), turn) : confirm(items);
  }, id);
}

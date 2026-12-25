/**
 * Asks again when an answer is slow, and returns the first good one.
 *
 * Earlier tries keep running, because a slow answer can still arrive first. When one try
 * succeeds, or the time limit passes, every other try stops. Only for reads: a repeated
 * write could book twice.
 */
export async function firstAnswer(ask, { tries = 3, everyMs = 2500, limitMs = 12_000 } = {}) {
  const stop = new AbortController();
  const limit = setTimeout(() => stop.abort(new Error(`No answer in ${limitMs / 1000} seconds`)), limitMs);
  const attempt = async (index) => {
    if (index) await pause(index * everyMs, stop.signal);
    return ask(stop.signal);
  };
  try {
    return await Promise.any(Array.from({ length: tries }, (_, index) => attempt(index)));
  } catch (error) {
    throw error.errors?.at(-1) ?? error; // The last try's reason, not the list of all of them.
  } finally {
    clearTimeout(limit);
    stop.abort();
  }
}

function pause(ms, signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => { clearTimeout(timer); reject(signal.reason); }, { once: true });
  });
}

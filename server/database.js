/**
 * The PostgreSQL connection that the server's files share.
 *
 *   DATABASE_URL                PostgreSQL (secret). CARE_RELAY_DATABASE_URL works too: Vercel puts
 *                               that prefix in front when the database was connected with it.
 *
 * Without either, nothing here runs, and the demo keeps its records in the visitor's browser.
 */
export const databaseUrl = (env) => env.DATABASE_URL || env.CARE_RELAY_DATABASE_URL || "";

const pools = new Map(); // One for each running copy of the function.

export async function poolOf(address) {
  if (!pools.has(address)) {
    pools.set(address, import("pg").then(({ default: pg }) => {
      const pool = new pg.Pool({ connectionString: address, max: 5, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 8000 });
      pool.on("error", () => {}); // A closed idle connection is replaced by itself.
      return pool;
    }));
  }
  return pools.get(address);
}

/** PostgreSQL's own errors have a five-character code. Anything else means that the connection broke. */
const lost = (error) => !/^[0-9A-Z]{5}$/.test(error.code ?? "") || error.code.startsWith("57P") || error.code.startsWith("08");

/**
 * One statement. A connection that was closed while the function slept fails on first use, so a
 * statement that is safe to repeat gets a second try on a new one.
 */
export async function ask(pool, sql, values) {
  try {
    return await pool.query(sql, values);
  } catch (error) {
    if (!lost(error)) throw error;
    return pool.query(sql, values);
  }
}

/**
 * Checks data against a JSON Schema, for the keywords that availability.schema.json uses.
 * A schema with any other keyword throws, so a rule can never be skipped in silence.
 */
const NOTES = ["$schema", "$id", "title", "description"];
const TYPES = {
  array: Array.isArray,
  object: (value) => value !== null && typeof value === "object" && !Array.isArray(value),
  string: (value) => typeof value === "string",
};
const DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

const RULES = {
  type: (value, type) => (TYPES[type](value) ? null : `must be ${type === "string" ? "text" : `an ${type}`}`),
  const: (value, only) => (value === only ? null : `must be ${JSON.stringify(only)}`),
  enum: (value, list) => (list.includes(value) ? null : `must be one of ${list.join(", ")}`),
  pattern: (value, pattern) => (new RegExp(pattern, "u").test(value) ? null : "has characters that are not allowed"),
  format: (value) => (DATE_TIME.test(value) && !Number.isNaN(Date.parse(value)) ? null : "must be a date and time with an offset"),
  minItems: (value, least) => (value.length >= least ? null : `needs at least ${least} items`),
  maxItems: (value, most) => (value.length <= most ? null : `has more than ${most} items`),
  required: (value, names) => {
    const missing = names.filter((name) => !Object.hasOwn(value, name));
    return missing.length ? `is missing ${missing.join(", ")}` : null;
  },
  additionalProperties: (value, _, schema) => {
    const extra = Object.keys(value).filter((name) => !Object.hasOwn(schema.properties, name));
    return extra.length ? `has a field that is not in the format: ${extra.join(", ")}` : null;
  },
};

/** Lists each problem with its place in the data. An empty list means the data is valid. */
export function schemaProblems(schema, value, path = "file") {
  for (const keyword of Object.keys(schema)) {
    if (!NOTES.includes(keyword) && !["items", "properties"].includes(keyword) && !RULES[keyword]) {
      throw new Error(`check-schema.js does not know the keyword "${keyword}".`);
    }
  }
  // The type comes first: the other rules expect it to be right.
  if (schema.type && RULES.type(value, schema.type)) return [`${path} ${RULES.type(value, schema.type)}`];
  const problems = Object.keys(RULES)
    .filter((keyword) => Object.hasOwn(schema, keyword))
    .map((keyword) => RULES[keyword](value, schema[keyword], schema))
    .filter(Boolean)
    .map((text) => `${path} ${text}`);
  if (schema.items) value.forEach((item, i) => problems.push(...schemaProblems(schema.items, item, `${path}[${i}]`)));
  for (const [name, part] of Object.entries(schema.properties ?? {})) {
    if (Object.hasOwn(value, name)) problems.push(...schemaProblems(part, value[name], `${path}.${name}`));
  }
  return problems;
}

/** Checks an availability file and also that no slot ID appears twice. */
export function availabilityProblems(schema, files) {
  const problems = schemaProblems(schema, files);
  if (problems.length) return problems;
  const ids = files.flatMap((file) => file.slots.map((slot) => slot.slot_id));
  return ids.filter((id, i) => ids.indexOf(id) !== i).map((id) => `slot ${id} appears twice`);
}

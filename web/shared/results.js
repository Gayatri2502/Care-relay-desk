/**
 * What an action gives back to an agent, as JSON Schema (the spec asks for one for structured
 * output, 2.1). A result holds only the fields that its schema names. So a field that somebody
 * adds later cannot reach a model or another site by accident.
 */
export const TEXT = { type: "string" };
export const NUMBER = { type: "number" };
export const WHOLE = { type: "integer" };
export const YES = { type: "boolean" };
export const list = (items) => ({ type: "array", items });
export const object = (properties, required = []) => ({ type: "object", additionalProperties: false, properties, required });

/** The value with only the fields of the schema. An empty field is left out. */
export function shaped(schema, value) {
  if (value === null || value === undefined) return undefined;
  if (schema.type === "array") return value.map((item) => shaped(schema.items, item));
  if (schema.type !== "object") return value;
  return Object.fromEntries(Object.keys(schema.properties).map((name) => [name, shaped(schema.properties[name], value[name])]).filter(([, kept]) => kept !== undefined));
}

/** An action whose results follow its outputSchema. "raw" is the function without that, for tests. */
export function withResult(action) {
  const { execute, outputSchema } = action;
  // Private data goes around the model, so it is no part of the declared result. The runtime keeps only the keys that the action names in slyData.
  const shape = ({ sly_data: secret, ...result }) => ({ ...shaped(outputSchema, result), ...(secret && action.slyData && { sly_data: secret }) });
  return {
    ...action,
    raw: execute,
    execute(...given) {
      const result = execute(...given);
      return result instanceof Promise ? result.then(shape) : shape(result);
    },
  };
}

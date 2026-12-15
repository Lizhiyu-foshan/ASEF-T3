import v1Schema from "../fixtures/asef.signal.v1.schema.json";
import v2Schema from "./schemas/asef.signal.v2.schema.json";

export interface ValidationResult {
  ok: boolean;
  schema: "v1" | "v2" | "unknown";
  errors: string[];
}

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOwn(obj: JsonObject, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function checkType(value: unknown, type: string): boolean {
  switch (type) {
    case "object":
      return isObject(value);
    case "array":
      return Array.isArray(value);
    case "string":
      return typeof value === "string";
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "boolean":
      return typeof value === "boolean";
    case "null":
      return value === null;
    default:
      return true;
  }
}

/**
 * Lightweight hand-written JSON Schema validator covering the keywords used by
 * ASEF signal v1/v2 schemas (type, required, properties, additionalProperties,
 * const, enum, minLength, pattern, items, not).
 */
function validateNode(value: unknown, schema: JsonObject, path: string, errors: string[]): void {
  if (typeof schema.type === "string" && !checkType(value, schema.type)) {
    errors.push(`${path}: expected type ${schema.type}`);
    return;
  }

  if ("const" in schema && value !== schema.const) {
    errors.push(`${path}: expected const ${JSON.stringify(schema.const)}`);
  }

  if (Array.isArray(schema.enum) && !schema.enum.some((item) => item === value)) {
    errors.push(`${path}: value ${JSON.stringify(value)} not in enum`);
  }

  if (typeof value === "string") {
    if (typeof schema.minLength === "number" && value.length < schema.minLength) {
      errors.push(`${path}: length < minLength ${schema.minLength}`);
    }
    if (typeof schema.pattern === "string" && !new RegExp(schema.pattern).test(value)) {
      errors.push(`${path}: does not match pattern ${schema.pattern}`);
    }
  }

  if (Array.isArray(value) && isObject(schema.items)) {
    const itemSchema = schema.items;
    value.forEach((item, index) => {
      validateNode(item, itemSchema, `${path}[${index}]`, errors);
    });
  }

  if (isObject(value)) {
    if (Array.isArray(schema.required)) {
      for (const key of schema.required) {
        if (typeof key === "string" && !hasOwn(value, key)) {
          errors.push(`${path}: missing required property "${key}"`);
        }
      }
    }

    const properties = isObject(schema.properties) ? schema.properties : {};
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!hasOwn(properties, key)) {
          errors.push(`${path}: additional property "${key}" is not allowed`);
        }
      }
    }

    for (const [key, propSchema] of Object.entries(properties)) {
      if (hasOwn(value, key) && isObject(propSchema)) {
        validateNode(value[key], propSchema, path ? `${path}.${key}` : key, errors);
      }
    }
  }

  if (isObject(schema.not)) {
    const subErrors: string[] = [];
    validateNode(value, schema.not, path, subErrors);
    if (subErrors.length === 0) {
      errors.push(`${path}: matches disallowed "not" schema`);
    }
  }
}

export function validateSignalAuto(envelope: object): ValidationResult {
  if (!isObject(envelope)) {
    return { ok: false, schema: "unknown", errors: ["envelope must be an object"] };
  }

  const version = envelope.schema_version;
  if (version !== "asef.signal/v1" && version !== "asef.signal/v2") {
    return {
      ok: false,
      schema: "unknown",
      errors: [`unknown schema_version: ${String(version)}`],
    };
  }

  const kind = version === "asef.signal/v1" ? "v1" : "v2";
  const schema: JsonObject = kind === "v1" ? v1Schema : v2Schema;
  const errors: string[] = [];

  validateNode(envelope, schema, "", errors);

  if (kind === "v2") {
    const source = envelope.source;
    if (hasOwn(envelope, "document") && source !== "REQUIREMENT_DOC") {
      errors.push(`document is only allowed when source is REQUIREMENT_DOC (got ${String(source)})`);
    }
    if (hasOwn(envelope, "prototype") && source !== "REFERENCE_PROTOTYPE") {
      errors.push(
        `prototype is only allowed when source is REFERENCE_PROTOTYPE (got ${String(source)})`,
      );
    }
  }

  return { ok: errors.length === 0, schema: kind, errors };
}

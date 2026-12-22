import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const TARGETS = new Set(["EXPORT_ONLY", "PR_ONLY", "STAGING", "PRODUCTION"]);
const USAGE = "Usage: node scripts/validate-config.mjs [--schema <path>] [--config <path>]";

function parseArgs(argv) {
  const options = {
    schema: "config/project.config.schema.json",
    config: "config/project.example.json",
  };
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag !== "--schema" && flag !== "--config") {
      throw new Error(`unknown argument: ${flag}`);
    }
    const value = argv[i + 1];
    if (value === undefined || value.startsWith("--")) {
      throw new Error(`${flag} requires a path`);
    }
    options[flag.slice(2)] = value;
    i++;
  }
  return options;
}

let options;
try {
  options = parseArgs(process.argv.slice(2));
} catch (error) {
  console.error(`ERROR: ${error.message}`);
  console.error(USAGE);
  process.exit(1);
}

function loadJson(label, pathOption) {
  const path = resolve(ROOT, pathOption);
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    console.error(`ERROR: cannot load ${label} ${pathOption}: ${error.message}`);
    process.exit(1);
  }
}

const schema = loadJson("schema", options.schema);
const config = loadJson("config", options.config);
const errors = [];
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const fail = (path, message) => errors.push(`${path}: ${message}`);

function resolveRef(ref) {
  if (!ref.startsWith("#/")) return undefined;
  let current = schema;
  for (const segment of ref.slice(2).split("/")) {
    if (!isObject(current) || !(segment in current)) return undefined;
    current = current[segment];
  }
  return current;
}

function validate(value, rule, path) {
  if (!isObject(rule)) return;
  if (rule.$ref !== undefined) {
    const resolved = resolveRef(rule.$ref);
    if (resolved === undefined) {
      fail(path, `unresolved schema reference ${rule.$ref}`);
      return;
    }
    validate(value, resolved, path);
    return;
  }
  if (Array.isArray(rule.enum) && !rule.enum.includes(value)) {
    fail(path, `must be one of ${rule.enum.join(", ")}`);
  }

  if (rule.type === "object") {
    if (!isObject(value)) {
      fail(path, "must be an object");
      return;
    }
    for (const key of rule.required ?? []) {
      if (!Object.hasOwn(value, key)) fail(`${path}.${key}`, "is required");
    }
    const properties = rule.properties ?? {};
    for (const key of Object.keys(value)) {
      if (rule.additionalProperties === false && !Object.hasOwn(properties, key)) {
        fail(`${path}.${key}`, "is not an allowed property");
      }
    }
    for (const [key, childRule] of Object.entries(properties)) {
      if (Object.hasOwn(value, key)) validate(value[key], childRule, `${path}.${key}`);
    }
    return;
  }

  if (rule.type === "array") {
    if (!Array.isArray(value)) {
      fail(path, "must be an array");
      return;
    }
    if (rule.minItems !== undefined && value.length < rule.minItems) {
      fail(path, `must contain at least ${rule.minItems} item(s)`);
    }
    if (rule.items !== undefined) {
      value.forEach((item, index) => validate(item, rule.items, `${path}[${index}]`));
    }
    return;
  }

  if (rule.type === "string") {
    if (typeof value !== "string") {
      fail(path, "must be a string");
      return;
    }
    if (rule.minLength !== undefined && value.length < rule.minLength) {
      fail(path, `must contain at least ${rule.minLength} character(s)`);
    }
    return;
  }

  if (rule.type === "boolean" && typeof value !== "boolean") {
    fail(path, "must be a boolean");
  } else if (rule.type === "integer" && !Number.isInteger(value)) {
    fail(path, "must be an integer");
  } else if (rule.type === "number" && typeof value !== "number") {
    fail(path, "must be a number");
  }
  if (typeof value === "number" && rule.minimum !== undefined && value < rule.minimum) {
    fail(path, `must be >= ${rule.minimum}`);
  }
}

validate(config, schema, "$");

if (isObject(config) && isObject(config.delivery)) {
  const delivery = config.delivery;
  const allowed = delivery.allowed_targets;

  if (!Array.isArray(allowed)) {
    fail("$.delivery.allowed_targets", "must be an array");
  } else {
    if (allowed.length === 0) fail("$.delivery.allowed_targets", "must not be empty");
    allowed.forEach((target, index) => {
      if (typeof target !== "string" || !TARGETS.has(target)) {
        fail(`$.delivery.allowed_targets[${index}]`, `unsupported delivery target: ${target}`);
      }
    });
    if (typeof delivery.target === "string" && !allowed.includes(delivery.target)) {
      fail("$.delivery.target", `${delivery.target} is not in delivery.allowed_targets`);
    }
    if (typeof delivery.mode === "string" && !allowed.includes(delivery.mode)) {
      fail("$.delivery.mode", `${delivery.mode} is not in delivery.allowed_targets`);
    }
  }
}

if (isObject(config) && isObject(config.harness) && isObject(config.harness.roles)) {
  for (const [name, role] of Object.entries(config.harness.roles)) {
    if (isObject(role) && typeof role.model === "string" && role.model.trim().length === 0) {
      fail(`$.harness.roles.${name}.model`, "must be a non-empty string");
    }
  }
}

console.log("=== config validation ===");
if (errors.length > 0) {
  for (const error of errors) console.error(`FAIL: ${error}`);
  console.error(`errors: ${errors.length}`);
  process.exit(1);
}
console.log("errors: 0");
console.log("PASS: config conforms to schema structure and delivery constraints");

import { readFileSync } from "node:fs";

// Validate example config against schema (structural check — no ajv dependency).
const schema = JSON.parse(readFileSync("D:/ASEF-T3/config/project.config.schema.json", "utf8"));
const config = JSON.parse(readFileSync("D:/ASEF-T3/config/project.example.json", "utf8"));

let errors = 0;
function validate(obj, sch, path) {
  if (sch.type === "object" && sch.required) {
    for (const r of sch.required) {
      if (!(r in obj)) { console.log(`MISSING: ${path}.${r}`); errors++; }
    }
  }
  if (sch.additionalProperties === false && sch.properties) {
    for (const k of Object.keys(obj)) {
      if (!sch.properties[k]) { console.log(`EXTRA: ${path}.${k}`); errors++; }
    }
    for (const k of Object.keys(obj)) {
      if (sch.properties[k] && sch.properties[k].type === "object" && sch.properties[k].properties) {
        validate(obj[k], sch.properties[k], `${path}.${k}`);
      }
      if (sch.properties[k] && sch.properties[k].$ref === "#/definitions/role") {
        // role validation
        if (!obj[k].provider || !obj[k].model) { console.log(`ROLE MISSING: ${path}.${k}`); errors++; }
      }
    }
  }
}

validate(config, schema, "$");
console.log("=== config validation ===");
console.log("errors:", errors);
if (errors > 0) process.exit(1);
console.log("PASS: example config conforms to schema structure");

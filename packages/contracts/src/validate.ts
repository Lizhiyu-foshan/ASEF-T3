import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import Ajv2020 from "ajv/dist/2020";

type AnyAjvSchema = Parameters<typeof ajv.compile>[0];

const here = path.dirname(fileURLToPath(import.meta.url));
const loadSchema = (name: string): AnyAjvSchema =>
  JSON.parse(readFileSync(path.join(here, "schemas", name), "utf8")) as AnyAjvSchema;

const ajv = new Ajv2020({ allErrors: true, strict: false });

export interface ValidationResult {
  ok: boolean;
  errors: string[];
}

function compileAndWrap(
  schema: Parameters<typeof ajv.compile>[0],
): (obj: unknown) => ValidationResult {
  const validate = ajv.compile(schema);
  return (obj: unknown) => {
    const ok = validate(obj) as boolean;
    return {
      ok,
      errors: ok
        ? []
        : (validate.errors ?? []).map(
            (e: { instancePath?: string; message?: string }) =>
              `${e.instancePath || "/"} ${e.message ?? "validation error"}`,
          ),
    };
  };
}

export const validateTaskContract = compileAndWrap(loadSchema("asef.task.v2.schema.json"));
export const validateEvidenceEvent = compileAndWrap(loadSchema("asef.evidence-event.v1.schema.json"));
export const validateSignal = compileAndWrap(loadSchema("asef.signal.v1.schema.json"));

/**
 * Delivery-target allowance check (M1-01 完成条件: 超出目标被识别).
 * The contract must declare a target within the deployment's allowed set.
 */
export function checkTargetAllowance(
  contract: { delivery?: { target?: string } },
  allowedTargets: readonly string[],
): boolean {
  const target = contract.delivery?.target;
  return typeof target === "string" && allowedTargets.includes(target);
}

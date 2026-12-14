import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { scanForSecrets } from "../src/index";

const here = path.dirname(fileURLToPath(import.meta.url));
const load = (rel: string) =>
  JSON.parse(readFileSync(path.join(here, "..", "fixtures", rel), "utf8"));

describe("secret scanning (AC-22: 密钥扫描失败阻止交付)", () => {
  it("finds no secrets in the clean valid contract", () => {
    const c = load("valid/task-t217-r3.export-only.json");
    expect(scanForSecrets(c).findings).toHaveLength(0);
  });

  it("flags an API key embedded in the objective", () => {
    const c = load("invalid/secret-in-objective.json");
    const res = scanForSecrets(c);
    expect(res.findings.length).toBeGreaterThan(0);
    expect(JSON.stringify(res.findings)).toMatch(/openai-key/);
    expect(JSON.stringify(res.findings)).toMatch(/objective/);
  });

  it("flags a PEM private key block in any nested string", () => {
    const doc = { nested: { note: "-----BEGIN RSA PRIVATE KEY-----" } };
    const res = scanForSecrets(doc);
    expect(res.findings.length).toBeGreaterThan(0);
  });

  it("flags github and aws token formats", () => {
    const doc = { a: "ghp_0123456789abcdefghij", b: "AKIAIOSFODNN7EXAMPLE" };
    const res = scanForSecrets(doc);
    expect(res.findings.length).toBe(2);
  });

  it("reports the JSON path of each finding", () => {
    const doc = { payload: { nested: { value: "ghp_0123456789abcdefghij" } } };
    const res = scanForSecrets(doc);
    expect(res.findings[0]?.path).toBe("payload.nested.value");
  });
});

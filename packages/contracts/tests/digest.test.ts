import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import {
  canonicalJson,
  sha256Hex,
  computeContractHash,
  computeEventHash,
  verifyEventHash,
} from "../src/index";

const here = path.dirname(fileURLToPath(import.meta.url));
const load = (rel: string) =>
  JSON.parse(readFileSync(path.join(here, "..", "fixtures", rel), "utf8"));

describe("canonical JSON (RFC 8785)", () => {
  it("is independent of key insertion order", () => {
    const a = { b: 1, a: { y: 2, x: 3 } };
    const b = { a: { x: 3, y: 2 }, b: 1 };
    expect(canonicalJson(a)).toBe(canonicalJson(b));
  });

  it("is deterministic across runs", () => {
    const o = { z: "last", a: 1, m: [3, 1, 2] };
    expect(canonicalJson(o)).toBe(canonicalJson(JSON.parse(JSON.stringify(o))));
  });

  it("uses no insignificant whitespace", () => {
    expect(canonicalJson({ a: 1, b: "x" })).toBe('{"a":1,"b":"x"}');
  });
});

describe("sha256 digest", () => {
  it("matches the known empty-input vector", () => {
    expect(sha256Hex("")).toBe(
      "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    );
  });
});

describe("contract hash (摘要变化被识别)", () => {
  it("excludes contract_hash from the digest input", () => {
    const c = load("valid/task-t217-r3.export-only.json");
    const h1 = computeContractHash(c);
    const c2 = { ...c, contract_hash: "sha256:" + "f".repeat(64) };
    expect(computeContractHash(c2)).toBe(h1);
  });

  it("changes when the objective changes", () => {
    const c = load("valid/task-t217-r3.export-only.json");
    const h1 = computeContractHash(c);
    const h2 = computeContractHash({ ...c, objective: "changed" });
    expect(h2).not.toBe(h1);
  });
});

describe("evidence event hash chain", () => {
  it("verifies the baked genesis event hash", () => {
    const e = load("valid/evidence-event-genesis.json");
    expect(verifyEventHash(e)).toBe(true);
  });

  it("detects tampering of any covered field", () => {
    const e = load("valid/evidence-event-genesis.json");
    const tampered = { ...e, actor: "someone-else" };
    expect(verifyEventHash(tampered)).toBe(false);
  });

  it("computes event_hash excluding event_hash itself", () => {
    const e = load("valid/evidence-event-genesis.json");
    const h1 = computeEventHash(e);
    const e2 = { ...e, event_hash: "sha256:" + "0".repeat(64) };
    expect(computeEventHash(e2)).toBe(h1);
  });
});

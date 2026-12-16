import { expect, it } from "vitest";
import { openLedger } from "../src/ledger";

it("AC-27/28: pin a version and reject reuse after withdrawal without rewriting history", () => {
  const db = openLedger(":memory:");
  const at = "2026-12-16T01:00:00Z";
  const old = { asset_id: "old", baseline: "rev1", hash: "sha256:" + "a".repeat(64) };
  const next = { ...old, asset_id: "new", predecessor_asset_id: "old", hash: "sha256:" + "b".repeat(64) };
  const start = (id: string, asset: typeof old) => db.startAttempt(id, "t", 1, 1, at, [asset]);
  expect(() => start("missing", old)).toThrow(/ASSET/);
  expect(() => db.registerAsset(next, "owner", at)).toThrow(/ASSET/);
  db.registerAsset(old, "owner", at);
  expect(() => db.registerAsset(old, "owner", at)).toThrow(/ASSET/);
  start("past", old);
  db.finishAttempt("past", "SUCCEEDED", at);
  const past = db.getEvidence("attempt-assets:past");
  expect(JSON.parse(past[0]!.payload)).toEqual([old]);
  db.registerAsset(next, "owner", at);
  expect(JSON.parse(db.getEvidence("asset:new")[0]!.payload).predecessor_asset_id).toBe("old");
  db.withdrawAsset("old", "owner", at);
  expect(db.getEvidence("asset:old").map(e => e.type)).toEqual(["REGISTERED", "WITHDRAWN"]);
  expect(() => start("reuse", old)).toThrow(/WITHDRAWN/);
  expect(db.getAttempt("reuse")).toBeNull();
  expect(() => start("changed", { ...next, hash: old.hash })).toThrow(/ASSET/);
  expect(() => start("base", { ...next, baseline: "other" })).toThrow(/ASSET/);
  start("fresh", next);
  expect(db.getEvidence("attempt-assets:past")).toEqual(past);
});

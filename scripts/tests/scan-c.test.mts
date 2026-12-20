import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
// @ts-expect-error scan-c.mjs is plain JavaScript without a declaration file.
import { sizeDir, topSizes } from "../scan-c.mjs";

let fixtureDir: string;
let rootDir: string;
let externalDir: string;
let linkPath: string;

beforeEach(() => {
  fixtureDir = mkdtempSync(path.join(tmpdir(), "scan-c-test-"));
  rootDir = path.join(fixtureDir, "root");
  externalDir = path.join(fixtureDir, "external");
  const firstDir = path.join(rootDir, "first");
  const secondDir = path.join(firstDir, "second");
  mkdirSync(secondDir, { recursive: true });
  mkdirSync(externalDir);

  writeFileSync(path.join(rootDir, "root.bin"), Buffer.alloc(3, 1));
  writeFileSync(path.join(firstDir, "middle.bin"), Buffer.alloc(5, 1));
  writeFileSync(path.join(secondDir, "deep.bin"), Buffer.alloc(7, 1));
  writeFileSync(path.join(externalDir, "outside.bin"), Buffer.alloc(1024, 1));

  linkPath = path.join(rootDir, "external-link");
  symlinkSync(externalDir, linkPath, process.platform === "win32" ? "junction" : "dir");
});

afterEach(() => {
  rmSync(fixtureDir, { recursive: true, force: true });
});

describe("junction-safe disk scanner", () => {
  it("sizeDir aggregates bytes across two nested directory levels", () => {
    expect(sizeDir(rootDir)).toBe(15);
  });

  it("sizeDir never follows a symlink or junction, including as its root", () => {
    expect(sizeDir(externalDir)).toBe(1024);
    expect(sizeDir(rootDir)).toBe(15);
    expect(sizeDir(linkPath)).toBe(0);
  });

  it("topSizes aggregates directories, sorts descending, and marks links without following them", () => {
    expect(topSizes(rootDir)).toEqual([
      { name: "first", bytes: 12, junction: false },
      { name: "root.bin", bytes: 3, junction: false },
      { name: "external-link", bytes: -1, junction: true },
    ]);
  });
});

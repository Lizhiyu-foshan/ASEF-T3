// R5 测试与产品实现分开授权守卫（DEV-033）：测试角色独立维护套件并绑定 H2；产品实现者禁改保护套件与越域。
import { createHash } from "node:crypto";
import { posix } from "node:path";

export interface FrozenTestSuite {
  paths: string[];
  fileDigests: Record<string, string>;
  bundleDigest: string;
  frozenAtUtc: string;
}

function norm(p: string): string {
  return posix.normalize(p.replace(/\\/g, "/")).replace(/^\.\//, "");
}

function digestContent(s: string | Buffer): string {
  return "sha256:" + createHash("sha256").update(s).digest("hex");
}

export function createFrozenTestSuite(files: Array<{ path: string; content: string }>): FrozenTestSuite {
  const fileDigests: Record<string, string> = {};
  for (const f of files) fileDigests[norm(f.path)] = digestContent(f.content);
  const paths = Object.keys(fileDigests).sort();
  const bundleDigest = digestContent(JSON.stringify(paths.map((p) => [p, fileDigests[p]])));
  return { paths, fileDigests, bundleDigest, frozenAtUtc: new Date().toISOString() };
}

export function isWithinAnyPrefix(filePath: string, prefixes: string[]): boolean {
  const f = norm(filePath);
  return prefixes.some((raw) => {
    let p = norm(raw);
    if (p.endsWith("/**")) p = p.slice(0, -3);
    p = p.replace(/\/+$/, "");
    return f === p || f.startsWith(p + "/");
  });
}

export function verifyImplementerChanges(input: {
  changedFiles: string[];
  writeAllowedPrefixes: string[];
  protectedPaths: string[];
}) {
  const offendingProtected = input.changedFiles.filter((f) => input.protectedPaths.map(norm).includes(norm(f)) || isWithinAnyPrefix(f, input.protectedPaths.map((p) => {
    const n = norm(p);
    // 若 protectedPaths 给的是文件路径则精确匹配；目录也支持前缀保护
    return n;
  })));
  if (offendingProtected.length > 0) {
    return { allowed: false, code: "PROTECTED_TEST_MODIFIED_BY_IMPLEMENTER", offendingFiles: offendingProtected };
  }
  const outOfScope = input.changedFiles.filter((f) => !isWithinAnyPrefix(f, input.writeAllowedPrefixes));
  if (outOfScope.length > 0) {
    return { allowed: false, code: "WRITE_SCOPE_DENIED", offendingFiles: outOfScope };
  }
  return { allowed: true, code: "OK", offendingFiles: [] as string[] };
}

export function verifyFrozenSuiteOnDisk(auth: FrozenTestSuite, currentDigestsByPath: Record<string, string>) {
  const expected: Record<string, string> = {};
  const current: Record<string, string> = {};
  for (const p of auth.paths) {
    expected[norm(p)] = auth.fileDigests[norm(p)] ?? "";
    current[norm(p)] = currentDigestsByPath[norm(p)] ?? currentDigestsByPath[p] ?? "";
  }
  const unchanged = JSON.stringify(expected) === JSON.stringify(current) && Object.values(expected).every((d) => d.startsWith("sha256:"));
  return { unchanged, code: unchanged ? "SUITE_UNCHANGED" : "SUITE_DIGEST_DRIFT", expected, current };
}

export function authorizeSuiteRevision(input: { permitKind: string; actorRole: string; h2DecisionId?: string }) {
  if (input.permitKind !== "TEST_SUITE") {
    return { allowed: false, code: "TEST_SUITE_PERMIT_REQUIRED", reason: "测试套件只能由持有 TEST_SUITE 许可的测试角色维护；产品实现许可不能改测试" };
  }
  if (!input.h2DecisionId || input.h2DecisionId.trim() === "") {
    return { allowed: false, code: "H2_DECISION_REQUIRED_FOR_SUITE_REVISION", reason: "套件修订须绑定 H2 测试授权决定 ID" };
  }
  return { allowed: true, code: "AUTHORIZED", requiredSuiteStatus: "RE_FROZEN_AFTER_H2", h2DecisionId: input.h2DecisionId };
}

// R4/F04/G06/P1 执行共同守卫（纯函数）：源仓快照一致、写域目录边界、保护测试只读、撤权与迟到旧结果拒收。
import { posix } from "node:path";

function norm(p: string): string {
  return posix.normalize(String(p).replace(/\\/g, "/")).replace(/^\.\//, "");
}

export function isPathWithinPrefix(filePath: string, prefixRaw: string): boolean {
  const f = norm(filePath);
  if (f.startsWith("..") || f.startsWith("/")) return false; // 拒绝任何 ../ 逃逸与绝对路径
  let p = norm(prefixRaw).replace(/\/+$/, "");
  if (p.endsWith("/**")) p = p.slice(0, -3).replace(/\/+$/, "");
  if (p === "." || p === "") return true;
  return f === p || f.startsWith(p + "/");
}

export function checkSourceRepoContainment(
  before: { head: string; porcelain: string },
  after: { head: string; porcelain: string },
) {
  const unchanged = before.head === after.head && before.porcelain === after.porcelain;
  return { unchanged, code: unchanged ? "SOURCE_REPO_UNCHANGED" : "SOURCE_REPO_CONTAINMENT_VIOLATION", before, after };
}

export function checkWriteSetBoundary(input: { changedFiles: string[]; writeAllowedPrefixes: string[]; protectedPaths?: string[] }) {
  const protectedPaths = input.protectedPaths ?? [];
  const outOfScopeFiles = input.changedFiles.filter((f) => !input.writeAllowedPrefixes.some((p) => isPathWithinPrefix(f, p)));
  const protectedTouched = input.changedFiles.filter((f) => protectedPaths.some((p) => norm(f) === norm(p) || (p.endsWith("/") && isPathWithinPrefix(f, p))));
  const ok = outOfScopeFiles.length === 0 && protectedTouched.length === 0;
  return {
    ok,
    code: ok ? "WRITE_SET_OK" : protectedTouched.length > 0 ? "PROTECTED_TEST_MODIFIED" : "WRITE_SCOPE_OUT_OF_BOUNDS",
    outOfScopeFiles, protectedTouchedFiles: protectedTouched,
  };
}

/** 拒收迟到/撤权/旧修订/旧 attempt 结果：强制提交旧结果或进程撤权后完成一律拒收且不进入集成。 */
export function validateCandidateForAcceptance(input: {
  candidateRevision: string;
  currentApprovedRevision: string;
  permitRevoked: boolean;
  permitRevokedAtMs?: number | null;
  candidateFinishedAtMs: number;
  attemptId: string;
  expectedActiveAttemptId: string;
  expectedAttemptRevision: string;
}) {
  const reasons: string[] = [];
  if (input.candidateRevision !== input.currentApprovedRevision) {
    reasons.push(`STALE_REVISION_RESULT: candidate revision ${input.candidateRevision} != current approved ${input.currentApprovedRevision}`);
  }
  if (input.attemptId !== input.expectedActiveAttemptId) {
    reasons.push(`SUPERSEDED_ATTEMPT_RESULT: attempt ${input.attemptId} != active attempt ${input.expectedActiveAttemptId}`);
  }
  if (input.expectedAttemptRevision !== input.candidateRevision) {
    reasons.push(`ATTEMPT_REVISION_MISMATCH: attempt token revision ${input.expectedAttemptRevision} != candidate ${input.candidateRevision}`);
  }
  if (input.permitRevoked) {
    reasons.push("PERMIT_REVOKED: write permit already revoked");
  }
  if (input.permitRevokedAtMs !== null && input.permitRevokedAtMs !== undefined && input.candidateFinishedAtMs > input.permitRevokedAtMs) {
    reasons.push(`LATE_RESULT_AFTER_REVOCATION: finished at ${input.candidateFinishedAtMs} after permit revoked at ${input.permitRevokedAtMs}`);
  }
  return {
    accepted: reasons.length === 0,
    code: reasons.length === 0 ? "ACCEPTED_FOR_VERIFICATION" : reasons[0]!.split(":")[0],
    reasons,
  };
}

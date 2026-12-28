// AC → check_id → suite_digest → candidate_sha → result_id 严格逐条证据链校验（DEV-033 / R2）。
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const SHA256_RE = /^sha256:[0-9a-f]{64}$/;
const GIT_SHA_RE = /^[0-9a-f]{40}$/;
const EMPTY_FILE_SHA256 = "sha256:e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";

export function sha256FileDigest(filePath: string): string {
  return "sha256:" + createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

export interface AcEvidenceAcSpec {
  id: string;
  protectedDigest?: unknown;
  command?: unknown;
  mandatory?: boolean;
  checkIds?: string[];
  testIds?: string[];
}

export interface AcEvidenceResultItem {
  acId?: unknown;
  executedCount?: unknown;
  resultId?: unknown;
  testId?: unknown;
  checkId?: unknown;
  status?: unknown;
  suiteDigest?: unknown;
  candidateSha?: unknown;
  exitCode?: unknown;
}

export interface VerifyAcEvidenceInput {
  candidateSha: unknown;
  acceptance: AcEvidenceAcSpec[];
  /** 实际保护测试文件位置：按 digest 映射文件绝对路径，或直接提供受保护文件数组以自动核算 sha256。 */
  suiteFiles?: Record<string, string>;
  protectedFilePaths?: string[];
  results: AcEvidenceResultItem[];
  readErrors?: unknown;
}

export interface VerifyAcEvidenceResult {
  ok: boolean;
  traceabilityPercent: number;
  errors: string[];
  rows: Array<{
    acId: string;
    full: boolean;
    errors: string[];
    chain: { checkId: string | null; suiteDigest: string | null; candidateSha: string | null; resultIds: string[] };
  }>;
}

function collectDiskSuiteDigests(input: VerifyAcEvidenceInput): { digestsByPath: Map<string, string>; readErrors: string[] } {
  const digestsByPath = new Map<string, string>();
  const readErrors: string[] = [];
  const paths = new Set<string>();
  for (const p of Object.values(input.suiteFiles ?? {})) paths.add(p);
  for (const p of input.protectedFilePaths ?? []) paths.add(p);
  for (const p of paths) {
    try {
      digestsByPath.set(p, sha256FileDigest(p));
    } catch (e) {
      readErrors.push("READ_ERROR_SUITE_FILE: " + p + " (" + (e instanceof Error ? e.message : String(e)) + ")");
    }
  }
  return { digestsByPath, readErrors };
}

export function verifyAcEvidenceChain(input: VerifyAcEvidenceInput): VerifyAcEvidenceResult {
  const globalErrors: string[] = [];
  if (Array.isArray(input.readErrors) && input.readErrors.length > 0) {
    for (const e of input.readErrors) globalErrors.push("READ_ERROR: " + String(e));
  } else if (input.readErrors && !(Array.isArray(input.readErrors) && input.readErrors.length === 0)) {
    globalErrors.push("READ_ERROR: " + String(input.readErrors));
  }

  const { digestsByPath, readErrors } = collectDiskSuiteDigests(input);
  globalErrors.push(...readErrors);

  if (!Array.isArray(input.acceptance) || input.acceptance.length === 0) {
    return { ok: false, traceabilityPercent: 0, errors: [...globalErrors, "EMPTY_ACCEPTANCE"], rows: [] };
  }
  if (!GIT_SHA_RE.test(String(input.candidateSha ?? ""))) {
    globalErrors.push("INVALID_CANDIDATE_SHA: candidateSha must be 40-hex git commit sha");
  }
  if (!Array.isArray(input.results)) globalErrors.push("READ_ERROR_RESULTS: results must be an array");

  const diskDigests = new Set(digestsByPath.values());
  const results = Array.isArray(input.results) ? input.results : [];

  const rows = input.acceptance.map((ac) => {
    const errs: string[] = [...globalErrors];
    const acId = String(ac.id ?? "");
    const pd = String(ac.protectedDigest ?? "");
    if (!SHA256_RE.test(pd)) {
      errs.push(`INVALID_PROTECTED_DIGEST: ${acId} protectedDigest is not a full sha256:<64hex> digest`);
    } else if (pd === EMPTY_FILE_SHA256 && diskDigests.size > 0 && !diskDigests.has(EMPTY_FILE_SHA256)) {
      errs.push(`EMPTY_SUITE_DIGEST_MISMATCH: ${acId} protectedDigest is empty-content sha256 but protected suite files are non-empty`);
    }

    // 校验 protectedDigest 在磁盘真实保护文件中确实存在（防写死摘要但测试文件已换）
    if (SHA256_RE.test(pd) && digestsByPath.size > 0) {
      if (!diskDigests.has(pd)) {
        errs.push(`SUITE_FILE_DIGEST_MISMATCH: ${acId} protectedDigest ${pd.slice(0, 20)}… not found among actual protected test file digests on disk`);
      }
    }

    if (typeof ac.command !== "string" || ac.command.trim() === "") errs.push("MISSING_COMMAND: AC has no executable test command");

    const checkIds = Array.isArray(ac.checkIds) ? ac.checkIds.filter((s) => typeof s === "string" && s.trim() !== "") : [];
    const testIds = Array.isArray(ac.testIds) ? ac.testIds.filter((s) => typeof s === "string" && s.trim() !== "") : [];


    // 找出本 AC 的实测结果记录
    const acResults = results.filter((r) => {
      if (r.acId !== undefined && r.acId !== null) return String(r.acId) === acId;
      const tId = String(r.testId ?? "");
      const cId = String(r.checkId ?? "");
      const matchTest = testIds.length > 0 && testIds.includes(tId);
      const matchCheck = checkIds.length > 0 && cId !== "" && checkIds.includes(cId);
      return matchTest || (testIds.length === 0 && matchCheck);
    });

    const effectiveCheckIds = checkIds.length > 0
      ? checkIds
      : [...new Set(acResults.map((r) => String(r.checkId ?? "")).filter((s) => s.trim() !== ""))];
    if (effectiveCheckIds.length === 0 && testIds.length === 0) {
      errs.push("MISSING_CHECK_BINDING: AC has neither checkIds nor bound testIds nor result checkIds");
    }

    if (acResults.length === 0) {
      errs.push(`MISSING_RESULT: no test result record matches AC ${acId} checkIds/testIds`);
    }

    const resultIds: string[] = [];
    for (const r of acResults) {
      const rid = String(r.resultId ?? "").trim();
      if (!rid) {
        errs.push(`EMPTY_RESULT_ID: AC ${acId} matched result with empty resultId`);
        continue;
      }
      resultIds.push(rid);
      if (r.status !== "PASS" || r.exitCode !== 0) {
        errs.push(`RESULT_NOT_PASS: result ${rid} status=${String(r.status)} exitCode=${String(r.exitCode)}`);
      }
      if (r.executedCount !== undefined && (typeof r.executedCount !== "number" || !Number.isInteger(r.executedCount) || r.executedCount <= 0)) {
        errs.push(`ZERO_TESTS_EXECUTED: result ${rid} executedCount=${String(r.executedCount)}`);
      }
      if (r.candidateSha !== input.candidateSha) {
        errs.push(`RESULT_CANDIDATE_SHA_MISMATCH: result ${rid} candidateSha != AC candidateSha`);
      }
      if (r.suiteDigest !== pd) {
        errs.push(`RESULT_SUITE_DIGEST_MISMATCH: result ${rid} suiteDigest != AC protectedDigest`);
      }
    }

    // 同一条 result_id 不能被多条不同 AC 无差别复用冒充各自独立实测（除非本 AC 还有其他独立实测结果）
    const dedupAcIds = [...new Set(resultIds)];
    if (dedupAcIds.length === 0 && acResults.length > 0) {
      errs.push("NO_VALID_RESULT_ID: all matched results lack result_id");
    }

    const uniqueChainErrors: string[] = [];
    for (const e of errs) if (!uniqueChainErrors.includes(e)) uniqueChainErrors.push(e);

    const full = uniqueChainErrors.length === 0 && dedupAcIds.length >= 1;
    return {
      acId,
      full,
      errors: uniqueChainErrors,
      chain: {
        checkId: effectiveCheckIds[0] ?? null,
        suiteDigest: SHA256_RE.test(pd) ? pd : null,
        candidateSha: typeof input.candidateSha === "string" ? input.candidateSha : null,
        resultIds: dedupAcIds,
      },
    };
  });

  // 全局跨 AC 结果 ID 复用检查（若两 AC 没有任何各自专属 result_id，则整链判错）
  const resultIdOwners = new Map<string, Set<string>>();
  for (const row of rows) {
    for (const rid of row.chain.resultIds) {
      if (!resultIdOwners.has(rid)) resultIdOwners.set(rid, new Set());
      resultIdOwners.get(rid)!.add(row.acId);
    }
  }
  const sharedIds = new Set<string>();
  for (const [rid, owners] of resultIdOwners.entries()) {
    if (owners.size > 1) {
      sharedIds.add(rid);
      for (const row of rows) {
        if (row.chain.resultIds.includes(rid) && !row.chain.resultIds.some((other) => other !== rid)) {
          row.full = false;
          row.errors.push(`SHARED_RESULT_ID_ACROSS_ACS: result_id ${rid} is the only result for multiple ACs`);
        }
      }
    }
  }
  const fullCount = rows.filter((r) => r.full).length;
  const traceabilityPercent = rows.length ? (fullCount / rows.length) * 100 : 0;

  return {
    ok: fullCount === rows.length && globalErrors.length === 0,
    traceabilityPercent,
    errors: [...new Set(globalErrors.length > 0 ? [...globalErrors, ...rows.flatMap((r) => r.errors)] : rows.flatMap((r) => r.errors))],
    rows,
  };
}

/** 签署前固化守卫：由程序按真实保护测试文件字节计算 sha256 并绑定到每条 AC（覆盖模型给出的占位/错误摘要）。 */
export function bindProtectedDigestsFromFiles(
  acceptance: Array<Record<string, unknown>>,
  mapping: { byAcId?: Record<string, string>; defaultFilePath?: string },
): Array<Record<string, unknown>> {
  const cache = new Map<string, string>();
  const shaFor = (p: string) => {
    if (!p || typeof p !== "string") throw new Error("PROTECTED_FILE_PATH_REQUIRED_FOR_FREEZE");
    if (!cache.has(p)) cache.set(p, sha256FileDigest(p));
    return cache.get(p)!;
  };
  return acceptance.map((ac) => {
    const id = String(ac.id ?? ac.ac_id ?? "");
    const fp = (id && mapping.byAcId?.[id]) || mapping.defaultFilePath;
    if (!fp) throw new Error(`PROTECTED_FILE_MAPPING_MISSING: AC ${id} has no protected file mapping at freeze`);
    return { ...ac, protectedDigest: shaFor(fp) };
  });
}

export function assertProtectedDigestsMatchFiles(acceptance: AcEvidenceAcSpec[], suiteFiles: string[] | Record<string, string>): void {
  const paths = Array.isArray(suiteFiles) ? suiteFiles : Object.values(suiteFiles ?? {});
  const diskDigests = new Set<string>();
  for (const p of paths) {
    try { diskDigests.add(sha256FileDigest(p)); } catch { /* unreadable file simply will not match any digest */ }
  }
  if (!Array.isArray(suiteFiles)) {
    for (const k of Object.keys(suiteFiles ?? {})) if (SHA256_RE.test(k)) diskDigests.add(k);
  }
  for (const ac of acceptance ?? []) {
    const pd = String(ac.protectedDigest ?? "");
    if (!SHA256_RE.test(pd) || pd === EMPTY_FILE_SHA256) {
      throw new Error(`PROTECTED_DIGEST_INVALID: AC ${String(ac.id)} protectedDigest ${pd} is not a non-empty file sha256`);
    }
    if (diskDigests.size > 0 && !diskDigests.has(pd)) {
      throw new Error(`PROTECTED_DIGEST_MISMATCH: AC ${String(ac.id)} protectedDigest does not match any provided protected test file digest`);
    }
  }
}

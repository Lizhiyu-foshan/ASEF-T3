// 评审独立用例门与里程碑解析纯函数（DEV-033 / R3；受控回归见 scripts/tests/r3-engineering-gates.test.mts）。
// 规则收紧说明：M8 已关闭 R04–R06，故 M7+ 统一要求全部 23 个指定 ID（C01–C06＋R01–R17）实测通过，
// 0 跳过、0 TODO、0 失败、进程 exit=0、TAP summary pass=23 / fail=0 / skipped=0。20 项通过或跳过必需项一律 FAIL。

export const REQUIRED_REVIEW_IDS: readonly string[] = [
  "C01", "C02", "C03", "C04", "C05", "C06",
  ...Array.from({ length: 17 }, (_, i) => "R" + String(i + 1).padStart(2, "0")),
];

export function parseMilestoneStage(input: string): { ok: boolean; stage: string; num: number } {
  const s = String(input ?? "").trim().toUpperCase();
  const m = /^M(\d{1,3})$/.exec(s);
  if (!m || m[1] === undefined) return { ok: false, stage: s, num: -1 };
  const num = Number(m[1]);
  if (!Number.isInteger(num) || num < 0 || num > 999) return { ok: false, stage: s, num: -1 };
  return { ok: true, stage: `M${num}`, num };
}

export interface ReviewGateResult {
  pass: boolean;
  passCount: number;
  failCount: number;
  skipCount: number;
  okIds: string[];
  missingIds: string[];
  failedIds: string[];
  skippedIds: string[];
  reason: string;
}

interface TapCaseLine {
  ok: boolean;
  id: string;
  directive: string;
}

function extractCaseId(description: string): string {
  const m = /^\s*([A-Za-z]+\d+)\b/.exec(description);
  return m?.[1] ?? description.trim();
}

export function evaluateReviewGate(
  tapText: string,
  exitCode: number | null,
  options: { requiredIds?: readonly string[] } = {},
): ReviewGateResult {
  const required = [...(options.requiredIds ?? REQUIRED_REVIEW_IDS)];
  const clean = String(tapText ?? "").replace(/\x1b\[[0-9;]*m/g, "");
  const lines = clean.split(/\r?\n/);

  const cases: TapCaseLine[] = [];
  let summaryPass: number | null = null;
  let summaryFail: number | null = null;
  let summarySkipped: number | null = null;
  let summaryTodo: number | null = null;

  for (const line of lines) {
    const caseMatch = /^\s*(ok|not ok)\s+\d+\s+-\s+(.+)$/.exec(line);
    if (caseMatch) {
      const isOk = caseMatch[1] === "ok";
      const rest = (caseMatch[2] ?? "").trim();
      const hashIdx = rest.indexOf(" # ");
      const desc = hashIdx >= 0 ? rest.slice(0, hashIdx).trim() : rest;
      const directive = hashIdx >= 0 ? rest.slice(hashIdx + 1).toUpperCase() : "";
      cases.push({ ok: isOk, id: extractCaseId(desc), directive });
      continue;
    }
    const sumMatch = /^#\s+(pass|fail|skipped|todo)\s+(\d+)\s*$/i.exec(line.trim());
    if (sumMatch) {
      const kind = sumMatch[1]!.toLowerCase();
      const val = Number(sumMatch[2]);
      if (kind === "pass") summaryPass = val;
      else if (kind === "fail") summaryFail = val;
      else if (kind === "skipped") summarySkipped = val;
      else summaryTodo = val;
    }
  }

  const requiredSet = new Set(required);
  const okIds: string[] = [];
  const failedIds: string[] = [];
  const skippedIds: string[] = [];
  const seenIds = new Map<string, number>();

  for (const c of cases) {
    if (!requiredSet.has(c.id) && c.ok) continue; // 额外 ok 非必需用例不影响必需项核验（但仍统计 fail）
    if (c.id && (requiredSet.has(c.id) || c.id.length > 0)) {
      seenIds.set(c.id, (seenIds.get(c.id) ?? 0) + 1);
    }
    const hasSkipOrTodo = /\b(SKIP|TODO)\b/.test(c.directive);
    if (!c.ok) {
      failedIds.push(c.id);
    } else if (hasSkipOrTodo) {
      skippedIds.push(c.id);
    } else if (requiredSet.has(c.id)) {
      okIds.push(c.id);
    }
  }

  // 捕获非标准 ID 的 not ok 行
  const extraNotOk = cases.filter((c) => !c.ok && !requiredSet.has(c.id)).map((c) => c.id);
  for (const x of extraNotOk) if (!failedIds.includes(x)) failedIds.push(x);

  const missingIds = required.filter((id) => !okIds.includes(id));
  const duplicateIds = required.filter((id) => (seenIds.get(id) ?? 0) > 1);
  const passCount = summaryPass ?? okIds.length;
  const failCount = summaryFail ?? failedIds.length;
  const skipCount = summarySkipped ?? skippedIds.length;
  const todoCount = summaryTodo ?? 0;

  const reasons: string[] = [];
  if (exitCode !== 0) reasons.push(`process exit=${exitCode} (expected 0)`);
  if (summaryPass === null) reasons.push("missing TAP summary '# pass' line");
  if (passCount !== required.length) reasons.push(`summary pass=${passCount} != required ${required.length}`);
  if (okIds.length !== required.length) reasons.push(`ok required IDs=${okIds.length} != ${required.length}`);
  if (failCount !== 0 || failedIds.length > 0) reasons.push(`failed=${failCount} (${failedIds.join(",")})`);
  if (skipCount !== 0 || skippedIds.length > 0) reasons.push(`skipped=${skipCount} (${skippedIds.join(",")})`);
  if (todoCount !== 0) reasons.push(`todo=${todoCount}`);
  if (missingIds.length > 0) reasons.push(`missing/not-ok required IDs: ${missingIds.join(",")}`);
  if (duplicateIds.length > 0) reasons.push(`duplicate TAP IDs: ${duplicateIds.join(",")}`);

  return {
    pass: reasons.length === 0,
    passCount: okIds.length,
    failCount,
    skipCount,
    okIds: required.filter((id) => okIds.includes(id)),
    missingIds,
    failedIds,
    skippedIds,
    reason: reasons.length === 0 ? "all 23 required review IDs passed (0 failed, 0 skipped)" : reasons.join("; "),
  };
}

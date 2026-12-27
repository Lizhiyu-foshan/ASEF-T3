// 账实匹配的纯函数（无 IO），供 scripts/audit-stage.mts 使用；受控回归见 scripts/tests/ledger.test.mts。
// 2026-12-16 从 audit-stage.mts 抽出并扩充。此前判定逻辑内联在脚本里，出过解析缺陷且无法单测；
// 下面每条规则都对应一类真实发生过、而旧门禁没有拦住的账实不符：
//   - findDoneRows：旧规则只匹配精确的 "| DONE |"，"DONE（模块级）"行的证据从未被核对
//   - postCardOffenders / dirtyPathsOutsideAudit：交接卡 HEAD 滞后多个提交仍 PASS；审计跑在未提交的工作树上
//   - futureTimestampOffenders：本地时间被写成 UTC（多出 8 小时），账本与报告里累计 5 处以上

export const LEDGER_PATH = "docs/05-Development-Progress.md";
const AUDIT_DIR = "reports/audit/";

/** Only untracked reports from the current audit may coexist with committed inputs. */
export function cleanAuditInputs(porcelain: string): boolean {
  return porcelain.split(/\r?\n/).every(line => !line || /^\?\? reports\/audit\/[^/]+\.md$/.test(line));
}

export interface DoneRow {
  num: string;
  /** 证据列中第一个 reports/ 路径；没有则为空串 */
  report: string;
}

/** 任务表中状态为 DONE 或 DONE（限定说明，如"模块级"）的行。BLOCKED/TODO/REVIEW 等不算。 */
export function findDoneRows(doc: string, stage: string): DoneRow[] {
  if (!/^[A-Z0-9]+$/.test(stage)) return [];
  const re = new RegExp(`^\\| ${stage}-(\\d+) \\|[^|]*\\| DONE(?:（[^|）]*）)? \\|[^|]*\\|([^|]*)\\|`, "gm");
  const rows: DoneRow[] = [];
  for (const m of doc.matchAll(re)) {
    const evidence = m[2] ?? "";
    rows.push({ num: m[1] ?? "", report: (evidence.match(/reports\/[A-Za-z0-9._/-]+/) ?? [""])[0] ?? "" });
  }
  return rows;
}

/** 卡片 HEAD 之后允许改动的路径：审计报告与账本本身。出现其他路径说明卡片滞后于内容变更。 */
export function isLedgerOnlyPath(p: string): boolean {
  return p === LEDGER_PATH || p.startsWith(AUDIT_DIR);
}

export function postCardOffenders(changedPaths: string[]): string[] {
  return changedPaths.map((p) => p.trim()).filter((p) => p !== "" && !isLedgerOnlyPath(p));
}

/**
 * 解析 `git status --porcelain`（v1）输出，返回 reports/audit/ 以外的脏路径（含未跟踪）。
 * 注意账本本身不在豁免之列：账本有未提交改动时，被审计的就不是提交里的那份账本。
 */
export function dirtyPathsOutsideAudit(porcelain: string): string[] {
  const out: string[] = [];
  for (const raw of porcelain.split(/\r?\n/)) {
    if (raw === "") continue;
    let p = raw.length > 3 ? raw.slice(3) : "";
    const arrow = p.indexOf(" -> ");
    if (arrow !== -1) p = p.slice(arrow + 4);
    p = p.replace(/^"|"$/g, "");
    if (p !== "" && !p.startsWith(AUDIT_DIR)) out.push(p);
  }
  return out;
}

const ISO_Z = /(20\d\d-\d\d-\d\dT\d\d:\d\d(?::\d\d)?(?:\.\d+)?Z)/g;

/** 文本中最大的 UTC 时刻（毫秒纪元）；没有可解析的 ISO Z 时间则为 null。 */
export function maxUtcInstant(text: string): number | null {
  let max: number | null = null;
  for (const m of text.matchAll(ISO_Z)) {
    const t = Date.parse(m[1] ?? "");
    if (!Number.isNaN(t) && (max === null || t > max)) max = t;
  }
  return max;
}

export interface BlamedLine {
  file: string;
  /** 1 起始行号 */
  line: number;
  text: string;
  /** 最后写入该行的提交的 committer 时间（UTC ISO）；未提交的行为 null */
  committedIso: string | null;
}

/**
 * 解析 `git blame --line-porcelain -- <file>` 的真实输出（同时兼容历史单测夹具的 `hash <sha>` 行）。
 * 真实 porcelain 格式：每条文件行前都有 `<40hex sha> <origLine> <finalLine>` 头行；
 * 完整元数据块（author/committer/committer-time）只在某 sha 首次出现时输出，后续同 sha 行不带 committer-time！
 * DEV-033 修复：旧实现只认字面 "hash " 前缀（真实输出没有该前缀），导致 committedIso 串用上一个块的时间或滞留；
 * 现按 sha 缓存 committer-time，重复 sha 无头块时查缓存，全零哈希（Not Committed Yet）一律 committedIso=null。
 */
export function blameLines(porcelain: string, file: string): BlamedLine[] {
  const out: BlamedLine[] = [];
  const cacheByHash = new Map<string, string>();
  let hash = "";
  let committedIso: string | null = null;
  let n = 0;
  for (const raw of porcelain.split("\n")) {
    if (raw.startsWith("\t")) {
      out.push({ file, line: ++n, text: raw.slice(1).replace(/\r$/, ""), committedIso });
      continue;
    }
    const m = /^([0-9a-f]{40})(?:\s+\d+\s+\d+.*)?$/.exec(raw);
    if (m) {
      hash = m[1] ?? "";
    } else if (raw.startsWith("hash ")) {
      hash = raw.slice(5).trim();
    } else if (raw.startsWith("committer-time ")) {
      const sec = Number(raw.slice(15).trim());
      const iso = /^0+$/.test(hash) || !Number.isFinite(sec) ? null : new Date(sec * 1000).toISOString();
      committedIso = iso;
      if (iso !== null && /^[0-9a-f]{40}$/.test(hash)) cacheByHash.set(hash, iso);
      continue;
    } else {
      continue;
    }
    // 命中哈希头行（真实或夹具格式）：先取缓存（同 sha 再次出现时无 committer-time 头块，随后若有也会覆写为同值）
    if (/^0+$/.test(hash)) committedIso = null;
    else committedIso = cacheByHash.get(hash) ?? null;
  }
  return out;
}

/** 账本中需要核对时间的行：表格行（任务表的执行时间列、执行日志的时间列、交接卡更新时间）。 */
export function isTimeBearingLedgerLine(text: string): boolean {
  return text.startsWith("| ");
}

/** 报告中需要核对时间的行："- 时间:" / "- 运行时刻:" 头。 */
export function isTimeBearingReportLine(text: string): boolean {
  return /^- (时间|运行时刻)\s*[:：]/.test(text);
}

export interface FutureTimeOffender {
  file: string;
  line: number;
  text: string;
  lateMinutes: number;
}

/**
 * 行内声明的 UTC 时间不得晚于写入该行的提交时间（容忍 slackMs）。
 * 本机时区为 UTC+8：把本地时间直接写成 "…Z" 会让该时刻看起来在提交之后 0～8 小时。
 */
export function futureTimestampOffenders(lines: BlamedLine[], slackMs: number): FutureTimeOffender[] {
  const out: FutureTimeOffender[] = [];
  for (const l of lines) {
    if (l.committedIso === null) continue;
    const declared = maxUtcInstant(l.text);
    const committed = Date.parse(l.committedIso);
    if (declared === null || Number.isNaN(committed)) continue;
    if (declared - committed > slackMs) {
      out.push({ file: l.file, line: l.line, text: l.text.trim(), lateMinutes: Math.round((declared - committed) / 60_000) });
    }
  }
  return out;
}

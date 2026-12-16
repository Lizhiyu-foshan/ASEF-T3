// 交叉审计判定门（纯函数，可受控测试）。2026-12-16 从 cross-audit.mts 抽出。
// 判定顺序（fail-closed：任何不能确定的情况都不是 CONSISTENT）：
//   1. Codex 进程未 exit 0   → UNDETERMINED（结果文件一律不信任，哪怕是上一次留下的成功文件）
//   2. 文本出现 INCONSISTENT  → INCONSISTENT（优先；它包含 CONSISTENT 子串）
//   3. 无 "AUDIT RESULT: X/Y PASS" 行，或 X、Y 任一为 0 → UNDETERMINED（零项通过说明什么都没确定）
//   4. X !== Y                → PARTIAL（不得视为 CONSISTENT）
//   5. 出现 CONSISTENT        → CONSISTENT（唯一放行形态）
//   6. 其余                   → UNDETERMINED
export type Verdict = "CONSISTENT" | "INCONSISTENT" | "PARTIAL" | "UNDETERMINED";

export interface VerdictInput {
  /** Codex 本次写入的结果文件内容；进程失败时调用方必须传空串 */
  resultContent: string;
  /** 本次 Codex 进程是否 exit 0。false 一律不信任 resultContent */
  ranOk: boolean;
}

export interface VerdictOutput {
  verdict: Verdict;
  /** [通过数, 总数]；无法解析时为 null */
  ratio: [number, number] | null;
}

const RATIO_RE = /AUDIT RESULT:\s*(\d+)\s*\/\s*(\d+)\s*PASS/g;

export function computeVerdict(input: VerdictInput): VerdictOutput {
  if (!input.ranOk) return { verdict: "UNDETERMINED", ratio: null };
  const text = input.resultContent;

  // 取最后一个 AUDIT RESULT 行（Codex 可能先引用早先的结果再给最终结论）
  let ratio: [number, number] | null = null;
  for (const m of text.matchAll(RATIO_RE)) ratio = [Number(m[1]), Number(m[2])];

  if (/\bINCONSISTENT\b/.test(text)) return { verdict: "INCONSISTENT", ratio };
  if (ratio === null || ratio[0] === 0 || ratio[1] === 0) return { verdict: "UNDETERMINED", ratio };
  if (ratio[0] !== ratio[1]) return { verdict: "PARTIAL", ratio };
  // An earlier passing report quoted in the body is not the final ledger verdict.
  const lastResult = text.slice(text.lastIndexOf("AUDIT RESULT:"));
  const ledger = [...lastResult.matchAll(/Ledger-reality(?: consistency)?\s*:\s*[*`_ ]*([A-Z]+)/g)].pop();
  if (ledger?.[1] === "CONSISTENT") return { verdict: "CONSISTENT", ratio };
  return { verdict: "UNDETERMINED", ratio };
}

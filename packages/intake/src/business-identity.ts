// R6 跨渠道业务唯一身份识别与单提案归组（DEV-033）：群聊机器人消息、目录文件、GitHub Issue 同一业务键只归一个业务提案/活动任务。
// 识别顺序：显式 business_key 字段 > 文本中的「业务键: XXX / business_key=XXX」> BK-XXX 标签。

function extractTextFields(env: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const k of ["excerpt", "message", "text", "title", "body"]) {
    const v = env[k];
    if (typeof v === "string" && v) parts.push(v);
  }
  return parts.join("\n");
}

export function extractExplicitBusinessKey(env: Record<string, unknown>): string | null {
  const direct = env.business_key;
  if (typeof direct === "string" && direct.trim()) return "bk:" + direct.trim();

  const text = extractTextFields(env);
  const tagged = /(?:业务键|business[_ -]?key)\s*[:=：]\s*([^\s，。,;；#]+)/i.exec(text);
  if (tagged?.[1]) return "bk:" + tagged[1].trim();

  const bkTag = /#?(BK-[A-Za-z0-9_-]{2,})\b/i.exec(text);
  if (bkTag?.[1]) return "bk:" + bkTag[1].toUpperCase();

  // links 中的 business: 链接也可携带业务键
  const links = Array.isArray(env.links) ? env.links : [];
  for (const l of links) {
    if (typeof l === "string" && l.startsWith("business:")) return "bk:" + l.slice("business:".length).trim();
  }
  return null;
}

export interface ProposalGroup {
  groupKey: string;
  businessKey: string | null;
  signalIds: string[];
  deliveryIds: string[];
  sourceKinds: string[];
  sourceInstances: string[];
  sourceRefs: string[];
  activeSourceCount: number;
  withdrawnSourceCount: number;
}

/** 把跨渠道到达的信封按业务唯一键归组：同一业务键恰好 1 个提案组，多源作为该组多个来源引用；撤回源单独计数不另起提案。 */
export function groupSignalsIntoProposals(envelopes: Array<Record<string, unknown>>): {
  proposalCount: number;
  groups: ProposalGroup[];
} {
  const buckets = new Map<string, Array<Record<string, unknown>>>();
  for (const e of envelopes) {
    const bk = extractExplicitBusinessKey(e);
    const key = bk ? "explicit:" + bk : `obj:${String(e.project_id ?? "")}:${String(e.source_instance ?? "")}:${String(e.source_object_id ?? "")}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key)!.push(e);
  }
  const groups: ProposalGroup[] = [];
  for (const [key, list] of buckets.entries()) {
    const bySourceObject = new Map<string, { latestOp: string; latestRev: string; sourceInstance: string }>();
    for (const e of list) {
      const inst = String(e.source_instance ?? "");
      const obj = `${inst}|${String(e.source_object_id ?? "")}`;
      const prev = bySourceObject.get(obj);
      const rev = String(e.source_revision ?? "0");
      if (!prev || Number(rev) >= Number(prev.latestRev) || rev >= prev.latestRev) {
        bySourceObject.set(obj, { latestOp: String(e.operation ?? "UPSERT"), latestRev: rev, sourceInstance: inst });
      }
    }
    let withdrawn = 0;
    for (const v of bySourceObject.values()) if (v.latestOp === "DELETE") withdrawn++;
    const kinds = [...new Set(list.map((e) => String(e.source ?? "UNKNOWN")))];
    const instances = [...new Set(list.map((e) => String(e.source_instance ?? "")))];
    groups.push({
      groupKey: key,
      businessKey: extractExplicitBusinessKey(list[0] ?? {}),
      signalIds: list.map((e) => String(e.signal_id ?? "")).filter(Boolean),
      deliveryIds: list.map((e) => String(e.delivery_id ?? "")).filter(Boolean),
      sourceKinds: kinds,
      sourceInstances: instances,
      sourceRefs: [...new Set(list.map((e) => String(e.locator ?? `${e.source_instance}:${e.source_object_id}`)))],
      activeSourceCount: bySourceObject.size - withdrawn,
      withdrawnSourceCount: withdrawn,
    });
  }
  return { proposalCount: groups.length, groups };
}

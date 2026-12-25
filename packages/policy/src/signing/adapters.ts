// 多通道签署引擎的通道适配器实现（纯端口注入，不 import 任何具体产品库；宿主注入自己的 T3 客户端或主控对话端口即可）。
import type {
  ChannelPresentRequest, ConvergeResult, HumanSignChannel, LogicalChannelRole,
  RawChannelAnswer, SignChannelPresentation,
} from "./types";
import { validateCanonicalOptions } from "./engine";

/** T3 Needs you 客户端最小端口（由宿主用 t3 CLI 或 RPC 实现）；startGate 必须透传 options，能读回实际 choices 时返回 choices */
export interface T3SignChannelPort {
  startGate(spec: { decisionId: string; kind: string; summary: string; bindingDigest: string; options: string[] }): { runId: string; choices?: string[] };
  show(runId: string): { run: { status: string }; steps: Array<{ name: string; status: string; result?: unknown }> };
  signal(runId: string, waitName: string, choice: string, signalId: string): { ok: boolean; stdout?: string };
  cancel(runId: string, reason: string): void;
}

/** 主控 Harness 宿主端口（任意 Harness 均可实现：由当前主控会话自身提供呈现/取答/回写函数） */
export interface HostControlSignPort {
  presentToHost(req: ChannelPresentRequest): Promise<{ externalRef: string; presentedOptions?: string[] }>;
  pollHostAnswer(externalRef: string): Promise<RawChannelAnswer | null>;
  convergeOnHost(externalRef: string, choice: string, note?: string): Promise<ConvergeResult>;
  invalidateOnHost?(externalRef: string, reason: string): Promise<void>;
}

export interface HostQuestionView {
  header: string;
  question: string;
  options: Array<{ label: string; description: string }>;
  canonicalValues: string[]; // 与 options 按下标一一对应的规范选项值（投票只认 canonicalValues，绝不解析 label 文本猜值）
}

/**
 * 从同一份 ChannelPresentRequest 生成主控 Harness 提问参数（宿主 question 工具直接可用）：
 * - 只包含规范投票选项本身（1:1 且顺序一致），绝不额外混入「我已在另一端点过」「暂挂」等非投票按钮（同步轮询由引擎 pollOnce 负责）；
 * - 宿主拿到用户点选的下标/标签后调 resolveHostChoice 得回规范选项字符串再提交 vote。
 */
export function buildHostQuestionFromRequest(
  req: ChannelPresentRequest,
  opts?: { header?: string; labels?: Record<string, string>; descriptions?: Record<string, string> },
): HostQuestionView {
  const canonical = validateCanonicalOptions(req.options);
  return {
    header: opts?.header ?? `${req.kind} 签署`,
    question: `[${req.kind}] ${req.title}\n决定ID: ${req.decisionId}\n绑定摘要: ${req.bindingDigest}\n${req.body}\n（多通道同步：任一通道签署即生效并自动同步收敛到其余通道，无需重复签署）`,
    options: canonical.map((c) => ({
      label: opts?.labels?.[c] ?? c,
      description: opts?.descriptions?.[c] ?? `规范选项：${c}`,
    })),
    canonicalValues: [...canonical],
  };
}

/** 把宿主提问的用户点选（下标或 label）还原为规范选项字符串；不在选项表内的非投票文字一律拒绝 */
export function resolveHostChoice(view: HostQuestionView, selected: string | number): string {
  if (typeof selected === "number") {
    if (Number.isInteger(selected) && selected >= 0 && selected < view.canonicalValues.length) return view.canonicalValues[selected]!;
    throw new Error(`UNKNOWN_HOST_OPTION: index ${selected} out of range`);
  }
  const idx = view.options.findIndex((o) => o.label === selected);
  if (idx >= 0) return view.canonicalValues[idx]!;
  if (view.canonicalValues.includes(selected)) return selected;
  throw new Error(`UNKNOWN_HOST_OPTION: ${JSON.stringify(selected)} is not one of canonical options ${JSON.stringify(view.canonicalValues)}`);
}

/**
 * 通用 T3 Needs you 通道适配器（既可作 bot-ingress 的 T3 Chat 呈现，也可作指定呈现端，角色由配置注入）。
 * adapterKey 固定标识能力实现为 "t3-workflow-gate"，注册表键可自定义（默认 "t3-chat"）。
 */
export function createT3WorkflowChannel(
  channelId: string,
  role: LogicalChannelRole,
  port: T3SignChannelPort,
  adapterKey = "t3-chat",
): HumanSignChannel {
  return {
    channelId,
    adapterKey,
    role,
    async present(req: ChannelPresentRequest): Promise<SignChannelPresentation> {
      const summary = `${req.title}｜${req.body.slice(0, 180)}`;
      const started = port.startGate({ decisionId: req.decisionId, kind: req.kind, summary, bindingDigest: req.bindingDigest, options: [...req.options] });
      return {
        channelId, role, externalRef: started.runId, presentedAtUtc: req.expiresAtUtc,
        ...(started.choices !== undefined ? { presentedOptions: [...started.choices] } : {}),
      };
    },
    async pollAnswer(p: SignChannelPresentation): Promise<RawChannelAnswer | null> {
      const s = port.show(p.externalRef);
      const gate = s.steps.find((x) => x.name === "gate");
      if (gate && gate.status === "completed" && gate.result && typeof (gate.result as { choice?: unknown }).choice === "string") {
        const r = gate.result as { choice: string; answeredBy?: unknown };
        return {
          choice: r.choice,
          actorRef: String(r.answeredBy ?? "t3-user"),
          answeredAtUtc: new Date().toISOString(),
          rawReceiptRef: `${p.externalRef}:gate:${r.choice}:${String(r.answeredBy ?? "")}`,
          quote: r.choice,
        };
      }
      return null;
    },
    async converge(p: SignChannelPresentation, choice: string): Promise<ConvergeResult> {
      // 若 T3 端尚未有人回答，投递相同 choice 使卡片关闭；若已答过同值则幂等通过；已答异值则由引擎冲突机制拦截
      const cur = port.show(p.externalRef);
      const gate = cur.steps.find((x) => x.name === "gate");
      if (gate && gate.status === "completed" && gate.result) {
        const c = (gate.result as { choice?: string }).choice;
        if (c === choice) return { ok: true, alreadyHadSame: true };
        // 已答了不同值：收敛不能覆盖，返回失败让引擎走冲突判定
        return { ok: false, error: `T3 gate already answered with ${c}` };
      }
      if (["cancelled", "stopped", "failed"].includes(cur.run.status)) {
        return { ok: false, error: `T3 run ${cur.run.status}` };
      }
      const signalId = `conv-${p.channelId}-${p.externalRef}-${choice}`;
      const r = port.signal(p.externalRef, "gate", choice, signalId);
      if (!r.ok) return { ok: false, error: r.stdout };
      // 读回确认
      const back = port.show(p.externalRef);
      const bg = back.steps.find((x) => x.name === "gate");
      const bc = bg?.result && typeof (bg.result as { choice?: unknown }).choice === "string" ? (bg.result as { choice: string }).choice : null;
      return bc === choice ? { ok: true } : { ok: false, error: "converge readback mismatch" };
    },
    async invalidate(p: SignChannelPresentation, reason: string): Promise<void> {
      try { port.cancel(p.externalRef, reason); } catch { /* 已结束则忽略 */ }
    },
  };
}

/** 通用主控 Harness 通道适配器（不写死 OpenCode/Claude/Codex，由当前环境宿主端口实现） */
export function createHostControlChannel(
  channelId: string,
  adapterKey: string,
  port: HostControlSignPort,
): HumanSignChannel {
  return {
    channelId,
    adapterKey,
    role: "control-harness",
    async present(req: ChannelPresentRequest): Promise<SignChannelPresentation> {
      const r = await port.presentToHost(req);
      return {
        channelId, role: "control-harness", externalRef: r.externalRef, presentedAtUtc: req.expiresAtUtc,
        ...(r.presentedOptions !== undefined ? { presentedOptions: [...r.presentedOptions] } : {}),
      };
    },
    async pollAnswer(p: SignChannelPresentation): Promise<RawChannelAnswer | null> {
      return port.pollHostAnswer(p.externalRef);
    },
    async converge(p: SignChannelPresentation, choice: string, note?: string): Promise<ConvergeResult> {
      return port.convergeOnHost(p.externalRef, choice, note);
    },
    async invalidate(p: SignChannelPresentation, reason: string): Promise<void> {
      if (port.invalidateOnHost) await port.invalidateOnHost(p.externalRef, reason);
    },
  };
}

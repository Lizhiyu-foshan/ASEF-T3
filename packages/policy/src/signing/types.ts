// 框架级多通道签署协调器类型——通道可插拔，绝不绑定具体 Harness 或 IM 产品。

export type LogicalChannelRole =
  | "bot-ingress"       // 需求/机器人入口（如当前 T3 Chat，未来可换企业微信机器人等）
  | "control-harness";  // 主控 Harness 呈现端（按当前环境主控 provider 自动匹配）

export interface ChannelPresentRequest {
  decisionId: string;
  kind: string;                  // H1 / H2 / H3 / H4 / CONFLICT_ARBITRATION
  title: string;
  body: string;
  options: string[];             // 规范选项（如 ["APPROVE", "REJECT"]）
  bindingDigest: string;         // 被签对象摘要
  expiresAtUtc: string;
}

export interface SignChannelPresentation {
  channelId: string;
  role: LogicalChannelRole;
  externalRef: string;           // 通道侧句柄（T3 runId / 企微消息 ID / 主控会话待办句柄等）
  presentedAtUtc: string;
  /** 通道侧实际呈现给用户的选项（用于选项一致性读回核验）。能读回的适配器必须如实填写；未填写视为 UNREPORTED */
  presentedOptions?: string[];
}

export interface RawChannelAnswer {
  choice: string;                // 适配器已归一化为规范选项字符串（如 APPROVE / REJECT）
  actorRef: string;              // 签署主体标识（平台 user id / 主控操作者标识）
  answeredAtUtc: string;         // 通道侧报告的回答时刻
  rawReceiptRef: string;         // 原始回执引用（可查证）
  quote?: string;                // 脱敏后的原话摘要
}

export interface ConvergeResult {
  ok: boolean;
  externalReceiptRef?: string;
  alreadyHadSame?: boolean;
  error?: string;
}

export interface HumanSignChannel {
  readonly channelId: string;    // 逻辑实例 ID（配置中唯一）
  readonly adapterKey: string;   // 适配器标识（如 t3-chat、wecom-bot、opencode、custom-harness）
  readonly role: LogicalChannelRole;
  present(req: ChannelPresentRequest): Promise<SignChannelPresentation>;
  pollAnswer(p: SignChannelPresentation): Promise<RawChannelAnswer | null>;
  converge(p: SignChannelPresentation, choice: string, note?: string): Promise<ConvergeResult>;
  invalidate?(p: SignChannelPresentation, reason: string): Promise<void>;
}

/** 项目配置中的签署通道声明（不含任何写死产品名） */
export interface SigningChannelConfig {
  id: string;                    // 实例 ID，如 "bot-main" / "control"
  role: LogicalChannelRole;
  adapter: string;               // 适配器注册 key（如 "t3-chat"、"wecom-bot"，或主控 provider 名）
}

export interface AutoSigningConfig {
  /** bot 入口绑定哪个已配置通道 id（不指定则取第一个 role=bot-ingress 的通道） */
  botChannelId?: string;
  /** 主控 Harness provider 名（未显式给时从 harness.roles.coordinator.provider 自动读取） */
  controlHarnessProvider?: string;
  channels: SigningChannelConfig[];
}

export interface VoteRecord {
  voteId: string;
  sequence: number;              // 本协调器内单调接收序号（本地仲裁先后依据，避免跨机时钟偏差）
  channelId: string;
  channelRole: LogicalChannelRole;
  choice: string;
  actorRef: string;
  answeredAtUtc: string;
  receivedAtUtc: string;
  receivedAtMs: number;
  rawReceiptRef: string;
  quote?: string;
  classification: "COMMITTED_FIRST" | "AGREEMENT_ECHO" | "CONFLICT_TRIGGER" | "STALE_POST_CONVERGENCE" | "REJECTED_ROLE" | "REJECTED_EXPIRED";
}

export interface ConflictRecord {
  conflictId: string;
  firstVote: VoteRecord;
  conflictingVotes: VoteRecord[];
  detectedAtUtc: string;
  reason: string;
  status: "OPEN" | "ARBITRATED";
  arbitrationVoteId?: string;
}

export type CoordinatorStatus =
  | "PENDING"                 // 正常待签
  | "PARTIAL_PRESENTATION"    // 部分通道呈现失败（可见降级，不静默）
  | "DECIDED_CONVERGING"      // 已落首签，正在向其余通道收敛（窗口期！）
  | "DECIDED_SYNCED"          // 已收敛到所有活动通道
  | "CONFLICT_REVIEW"         // 窗口内异票冲突：冻结执行，等仲裁
  | "EXPIRED";                // 超时未决

export interface SignStateSnapshot {
  decisionId: string;
  kind: string;
  bindingDigest: string;
  options: string[];
  expiresAtMs: number;
  timeoutMs: number;
  version: number;             // 乐观锁版本号（每次状态变化 +1）
  status: CoordinatorStatus;
  executionHold: boolean;      // 任何未决/冲突/过期期间为 true；仅 DECIDED_* 无冲突时允许 false
  finalChoice: string | null;
  channelRefs: SignChannelPresentation[];   // 已呈现通道句柄
  channelConverged: Record<string, boolean>; // 各通道是否已确认收敛
  votes: VoteRecord[];         // 全部投票只追加（永不删除）
  conflicts: ConflictRecord[]; // 冲突历史只追加
  arbitrationHistory: Array<{ arbitrationVoteId: string; choice: string; arbitratorRef: string; atUtc: string; supersedesConflictId: string }>;
  syncWindowMs: number;        // 判定「近同时并发异票」的时间差阈值（毫秒）
  events: Array<{ seq: number; atUtc: string; type: string; detail: Record<string, unknown> }>;
}

export interface StateStore {
  load(): SignStateSnapshot | null;
  /** 乐观锁 CAS：仅当当前存储版本 === expectedVersion 时写入并返回 true，否则返回 false（调用方重读重判） */
  compareAndSwap(expectedVersion: number, next: SignStateSnapshot): boolean;
}

/** 仲裁角色校验接口（按项目角色配置验证 actorRef 是否有权签此门/此冲突仲裁） */
export interface RoleAuthorizer {
  canSign(actorRef: string, kind: string): boolean;
  canArbitrate(actorRef: string, kind: string): boolean;
}

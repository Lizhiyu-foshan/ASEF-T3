// ASEF 正式人工决定门工作流（T3 Needs you 入口）——由用户指令授权：多通道同步签署（T3 与当前主控 Harness 同步，具体主控由框架配置自动匹配）。
// 决定绑定 decisionId + kind + summary + bindingDigest；选项优先取 payload.options（>=2 项），未传时回落 ["APPROVE","REJECT"] 兼容旧卡；
// 30 分钟超时自动失败关闭（不落签署）。镜像同步：任一通道签署后由引擎/桥把相同 choice 投递到本 ask（--id 幂等），使各端收敛同一决定。
const { workflow, ask, stop, title } = T3;

export default workflow(
  "asef_decision_gate",
  {
    version: 1,
    payload: Schema.Struct({
      decisionId: Schema.String,
      kind: Schema.String,
      summary: Schema.String,
      bindingDigest: Schema.String,
      options: Schema.optional(Schema.Array(Schema.String)),
    }),
  },
  Effect.fn(function* (payload) {
    const shortBind = payload.bindingDigest.slice(0, 18);
    const choices = payload.options && payload.options.length >= 2 ? payload.options : ["APPROVE", "REJECT"];
    yield* title(`${payload.kind} ${payload.summary}`);
    const ans = yield* ask("gate", {
      title: `[${payload.kind}] ${payload.summary}\n决定ID: ${payload.decisionId}\n绑定摘要: ${shortBind}...\n选项: ${choices.join(" / ")}\n（多通道同步：任意一端签署即同步，另一端无需重复签署）`,
      choices,
      timeout: "24 hours", // 2026-12-26：人类决策者常隔数小时集中处理，30 分钟连续误过期；调为 24 小时硬超时（过期仍拒签）
    });
    if (Option.isNone(ans)) {
      return yield* stop("timeout or withdrawn without decision");
    }
    return {
      decisionId: payload.decisionId,
      bindingDigest: payload.bindingDigest,
      choice: ans.value.choice,
    };
  }),
);

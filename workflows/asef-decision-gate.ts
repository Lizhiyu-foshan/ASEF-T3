// ASEF 正式人工决定门工作流（T3 Needs you 入口）——由用户指令授权：T3 与 OpenCode CLI 双端同步签署。
// 决定绑定 decisionId + kind + summary + bindingDigest，选项 APPROVE / REJECT；30 分钟超时自动失败关闭（不落签署）。
// 原生镜像同步：OpenCode 端签署后由桥通过 workflow signal 把相同 choice 投递到同一 ask（--id 幂等），使两端落同一决定。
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
    }),
  },
  Effect.fn(function* (payload) {
    const shortBind = payload.bindingDigest.slice(0, 18);
    yield* title(`${payload.kind} ${payload.summary}`);
    const ans = yield* ask("gate", {
      title: `[${payload.kind}] ${payload.summary}\n决定ID: ${payload.decisionId}\n绑定摘要: ${shortBind}...\n（与 OpenCode 主控端同步：任意一端签署即同步，另一端无需重复签署）`,
      choices: ["APPROVE", "REJECT"],
      timeout: "30 minutes",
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

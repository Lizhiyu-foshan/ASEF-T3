// M0-02 最小工作流原型（DRAFT）——只写试验计数器，无业务副作用
//
// 依据: docs/user/workflows.md @ bde3b7372e2f0a78a41bcf7041e8e4c277694d5b（blob a9a7f3082）
// 目标: 支撑 P0-02（同键去重）、P0-03（问答身份）、P0-05 前置（结构化步骤与等待）
// 对应 04 §1 要求的最小工作流: 一个结构化步骤 + 一个等待问题 + 一个受限 Agent 步骤 + 结果查询（t3 workflow show）
// 状态: 按 workflows.md 文档编写，尚未对照已安装的 v0.1.16 实测。
//       标注 TODO 处须以真实 CLI/全局对象校正后再运行；不得在未校正前用于签署任何 P0。
//
// 安置位置: T3CODE_WORKFLOWS 目录（~/.t3/workflows/ 或配置路径），server 热重载。

const { workflow, step, ask, stop, title, agent, Schema, Effect, Option } = T3;

export default workflow(
  "m0_counter",
  {
    version: 1,
    payload: Schema.Struct({
      run_label: Schema.optional(Schema.String),
    }),
  },
  Effect.fn(function* (payload) {
    yield* title(`M0 probe: ${payload.run_label ?? "default"}`);

    // 1) 结构化步骤: 试验计数器（本原型唯一写入，仅工作流内部状态）
    // TODO: 跨 Run 持久计数是否走 store 全局（CLI 有 t3 workflow store）须实测；
    //       此处先以 Run 内计数满足"结构化步骤 + 可核对计数"的最低要求。
    const bumped = yield* step(
      "bump_counter",
      { returns: Schema.Number },
      Effect.succeed(1),
    );

    // 2) 等待问题: P0-03 人工问答点。原生回答记录 answeredAt / answeredBy。
    //    另以 t3 workflow withdraw 试验撤回路径（P0-03 撤回子场景）。
    const answer = yield* ask("probe_gate", {
      title: `M0 探测（bump=${bumped}）。继续？`,
      choices: ["Continue", "Hold"],
    });
    if (Option.isNone(answer) || answer.value.choice !== "Continue") {
      return yield* stop("held back by probe gate");
    }

    // 3) 受限 Agent 步骤: 无业务副作用。只要求回显固定字符串，不读写文件、不联网。
    // TODO: agent 全局的精确签名（prompt 传参、workspace/runtimeMode/returns）未在
    //       workflows.md 摘要中给出，须按 v0.1.16 实测校正；权限模式须显式受限（permission-modes.md）。
    const echo = yield* agent("echo_probe", {
      title: "M0 restricted echo",
      returns: Schema.Struct({ echoed: Schema.String }),
    });

    return { bumped, echoed: echo.echoed };
  }),
);

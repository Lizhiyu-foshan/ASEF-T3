// M0-02 最小工作流原型 v3（P0-02 实测版）——只写试验计数器，无业务副作用
//
// v2→v3 变更记录（依据 v0.1.16 server 实测日志，2026-12-13T18:11Z）：
//   - 关键修正：Schema / Effect / Option 是环境全局变量，不在 T3 对象上。
//     从 T3 解构 Schema 会得到 undefined（"Cannot read properties of undefined
//     (reading 'Struct')"）。T3 对象只提供 workflow / step / ask / stop / title 等。
//   - payload 用空 Struct：Schema.optional 的版本兼容性未验证，P0-02 不需要字段
//   - 注册名 = workflow() 第一个参数（server 日志确认格式 name@version），
//     与文件名无关；文件名只需匹配 ^[A-Za-z0-9_][\w.-]*\.(ts|mts|js|mjs)$
//
// 支撑检查：P0-02（同键去重 / 异键对照）、P0-03 前置（等待问题）、P0-05 前置（结构化步骤）
// agent 步骤仍留待 P0-04（需已认证 Provider）
// 部署位置：~/.t3/workflows/m0-counter.ts（server 热重载，日志可见加载结果）

const { workflow, step, ask, stop, title } = T3;

export default workflow(
  "m0_counter",
  {
    version: 1,
    payload: Schema.Struct({}),
  },
  Effect.fn(function* (payload) {
    yield* title(`M0 probe run`);

    // Structured step: the probe counter (the only state this workflow writes).
    const bumped = yield* step(
      "bump_counter",
      { returns: Schema.Number },
      Effect.succeed(1),
    );

    // Waiting question: P0-03 probe gate. Native answers record answeredAt / answeredBy;
    // withdraw makes this ask resolve as None.
    const answer = yield* ask("probe_gate", {
      title: `M0 probe (bump=${bumped}). Continue?`,
      choices: ["Continue", "Hold"],
    });
    if (Option.isNone(answer) || answer.value.choice !== "Continue") {
      return yield* stop("held back by probe gate");
    }

    return { bumped };
  }),
);

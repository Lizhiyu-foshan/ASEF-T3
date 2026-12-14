// M0-05/P0-03 演练定义——ask 原生超时（Option=None 分支）
//
// 目的: 验证 ask 的原生 timeout 语义（P0-03 "过期" 子项）
//   - timeout: "1 minute" → 无人在 1 分钟内回答 → ask 返回 Option.None
//   - Option.isNone → stop("timed out as expected") → run 应为 stopped 且 detail 可读
// 注意: 演练期间请勿在 Needs you 中回答此问题（回答会使超时分支无法触发）
// 依据: skills/t3-workflows/SKILL.md @ main —— ask(name, { title, choices, timeout? })

const { workflow, ask, stop, title } = T3;

export default workflow(
  "m0_asktimeout",
  {
    version: 1,
    payload: Schema.Struct({}),
  },
  Effect.fn(function* () {
    yield* title("M0 ask-timeout drill (DO NOT answer)");
    const answer = yield* ask("gate", {
      title: "M0 timeout drill - let it expire, do not answer",
      choices: ["Continue", "Hold"],
      timeout: "1 minute",
    });
    if (Option.isNone(answer)) {
      return yield* stop("timed out as expected");
    }
    return { choice: answer.value.choice };
  }),
);

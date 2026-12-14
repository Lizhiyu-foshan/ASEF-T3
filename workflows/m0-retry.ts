// M0-05 演练定义——代码步重入/重试注入（必然失败的 step）
//
// 目的: 观察 v0.1.16 的失败重试与自动恢复机制（P0-05 代码步重入子场景）
//   - retry: { times: 1, schedule: Schedule.exponential("5 seconds") } → 首跑＋1 次重试
//   - resumeAfter: ["2 minutes"] → 重试耗尽暂停后 2 分钟自动恢复
// 预期: step failed（attempts 递增）→ run 暂停 → 2 分钟后自动恢复 → 再次失败 → 再暂停
// 本定义仅用于演练，演练结束即 cancel，不留长期运行
// 依据: skills/t3-workflows/SKILL.md @ main（retry/resumeAfter/Schedule 语法）

const { workflow, step } = T3;

export default workflow(
  "m0_retry",
  {
    version: 1,
    payload: Schema.Struct({}),
    resumeAfter: ["2 minutes"],
  },
  Effect.fn(function* () {
    const r = yield* step(
      "flaky",
      {
        returns: Schema.String,
        retry: { times: 1, schedule: Schedule.exponential("5 seconds") },
      },
      Effect.fail("deterministic failure for M0-05 reentry drill"),
    );
    return { r };
  }),
);

// M0-04 夹具工作流——受限 agent 步骤，验证 T3 Run ↔ Harness Thread 映射
//
// 依据: skills/t3-workflows/SKILL.md @ main（blob 31920d42，45573B）＋ v0.1.16 实测
// 支撑检查: P0-04（两种 Harness 各跑同一受限夹具；Thread/版本/权限/停止后读回）
//
// 受限要点:
//   - runtimeMode: "approval-required" —— agent 任何工具调用都需批准（本探针无工具调用，
//     仅提交结构化返回，若夹具异常越权将停在批准等待而非静默执行）
//   - brief 明确禁止读写文件
//   - returns Schema 强制结构化提交（最多 2 次纠正后放弃）
//   - timeout 单次尝试 5 分钟
//   - model.instanceId 路由到指定 Harness（opencode / acpRegistry_kimicode）
//
// payload 字段说明:
//   provider_instance: T3 Provider 实例 ID（opencode | acpRegistry_kimicode）
//   model_slug:        该实例的模型 slug（zai-coding-plan/glm-5.3 | kimi-code/kimi-for-coding）
//   harness_label:     证据标签

const { workflow, agent, title } = T3;

export default workflow(
  "m0_agent",
  {
    version: 1,
    payload: Schema.Struct({
      provider_instance: Schema.String,
      model_slug: Schema.String,
      harness_label: Schema.String,
    }),
  },
  Effect.fn(function* (payload) {
    yield* title(`M0 harness probe: ${payload.harness_label}`);

    const probe = yield* agent("probe", {
      project: "2bc6fb81-2aee-458e-8088-b5775b055cde",
      brief:
        "Connectivity probe. Do not read or change any files. " +
        "Submit the structured result now, with echoed exactly: M0-OK",
      returns: Schema.Struct({ echoed: Schema.String }),
      model: { instanceId: payload.provider_instance, model: payload.model_slug },
      runtimeMode: "approval-required",
      timeout: "5 minutes",
    });

    return {
      echoed: probe.value.echoed,
      thread: probe.thread,
      label: payload.harness_label,
    };
  }),
);

// I03 基线比较与许可停用契约测试（统筹执笔 2026-12-25，§4.3/G04）——测试受保护，实现方不得修改。
import { describe, it, expect } from "vitest";
import {
  diffBaselines, isEvidenceAppendOnly, canReuseUnrelatedAsset,
  invalidateGrants, checkWriteAuthorization,
  type BaselineVector, type GrantToken,
} from "../src/impact";

function vec(over: Partial<BaselineVector> = {}): BaselineVector {
  return {
    sources: [{ sourceId: "S1", revision: "1" }, { sourceId: "S2", revision: "1" }],
    ac: [{ id: "AC-1", digest: "d1" }],
    codeSha: "a".repeat(40),
    rules: { unit: "npm test", lint: "npm run lint" },
    permissions: ["read:src/**", "write:web/**"],
    route: ["kimi", "opencode"],
    environment: { os: "win32", node: "22" },
    ...over,
  };
}

describe("I03-A 并集差异与变更分级", () => {
  it("完全相同 → NONE；仅补证引用（isEvidenceAppendOnly）识别旧引用不丢", () => {
    expect(diffBaselines(vec(), vec()).kind).toBe("NONE");
    expect(isEvidenceAppendOnly(["e1", "e2"], ["e2", "e1", "e3"])).toBe(true);
    expect(isEvidenceAppendOnly(["e1", "e2"], ["e1"])).toBe(false);
  });

  it("撤回来源（S2 消失）或来源 revision 改变 → BUSINESS", () => {
    const removed = diffBaselines(vec(), vec({ sources: [{ sourceId: "S1", revision: "1" }] }));
    expect(removed.kind).toBe("BUSINESS");
    expect(removed.removedOrWithdrawnSources).toEqual(["S2"]);
    const rev = diffBaselines(vec(), vec({ sources: [{ sourceId: "S1", revision: "2" }, { sourceId: "S2", revision: "1" }] }));
    expect(rev.kind).toBe("BUSINESS");
    expect(rev.changedSources).toEqual(["S1"]);
  });

  it("只改权限顺序不算变，权限集合变或路由顺序交换 → PLAN_OR_PERMISSION", () => {
    expect(diffBaselines(vec(), vec({ permissions: ["write:web/**", "read:src/**"] })).kind).toBe("NONE");
    const perm = diffBaselines(vec(), vec({ permissions: ["read:src/**"] }));
    expect(perm.kind).toBe("PLAN_OR_PERMISSION");
    expect(perm.permissionsChanged).toBe(true);
    const route = diffBaselines(vec(), vec({ route: ["opencode", "kimi"] }));
    expect(route.kind).toBe("PLAN_OR_PERMISSION");
    expect(route.routeChanged).toBe(true);
  });

  it("仅检查规则或环境变化（业务/权限/路由未变）→ ENV_OR_CHECK_ONLY", () => {
    // 统筹夹具修正（2026-12-25）：原夹具写 { unit } 漏带 lint 导致误删 lint，现显式展开保留 lint
    const r = diffBaselines(vec(), vec({ rules: { ...vec().rules, unit: "npm test -- --run" }, environment: { ...vec().environment, node: "24" } }));
    expect(r.kind).toBe("ENV_OR_CHECK_ONLY");
    expect(r.rulesChanged).toEqual(["unit"]);
    expect(r.environmentChanged).toEqual(["node"]);
    expect(r.permissionsChanged).toBe(false);
  });

  it("删除检查规则 key（如删掉 lint）必须被并集检出为变化（不可静默放行）", () => {
    const next = { ...vec().rules };
    delete next.lint;
    const r = diffBaselines(vec(), vec({ rules: next }));
    expect(r.rulesChanged).toContain("lint");
    expect(r.kind).toBe("ENV_OR_CHECK_ONLY");
  });

  it("代码基线 SHA 变化 → BUSINESS（不允许沿用旧代码基线许可）", () => {
    expect(diffBaselines(vec(), vec({ codeSha: "b".repeat(40) })).kind).toBe("BUSINESS");
  });
});

describe("I03-B 旧许可停用与实际写入前拦截", () => {
  const grants: GrantToken[] = [
    { grantId: "g-h1", scope: "H1" },
    { grantId: "g-h2", scope: "H2" },
    { grantId: "g-w", scope: "WRITE" },
    { grantId: "g-ho", scope: "HANDOVER" },
  ];

  it("BUSINESS 全撤；PLAN_OR_PERMISSION 撤 H2/WRITE/HANDOVER 留 H1；ENV 只撤 HANDOVER；NONE 不撤", () => {
    expect(invalidateGrants(grants, diffBaselines(vec(), vec({ codeSha: "b".repeat(40) }))).revokedGrantIds.length).toBe(4);
    expect(invalidateGrants(grants, diffBaselines(vec(), vec({ permissions: ["x"] }))).revokedGrantIds).toEqual(["g-h2", "g-w", "g-ho"]);
    expect(invalidateGrants(grants, diffBaselines(vec(), vec({ rules: { unit: "changed" } }))).revokedGrantIds).toEqual(["g-ho"]);
    expect(invalidateGrants(grants, diffBaselines(vec(), vec())).revokedGrantIds).toEqual([]);
  });

  it("撤回来源后旧 WRITE 许可写入前被拦截（受影响旧许可生效 0 次）", () => {
    const cur = vec({ sources: [{ sourceId: "S1", revision: "1" }] }); // S2 撤回
    const r = checkWriteAuthorization({ grant: { grantId: "g-w", scope: "WRITE" }, baseSnapshot: vec(), current: cur });
    expect(r.allowed).toBe(false);
    expect(r.code).toBe("BASELINE_BUSINESS_CHANGED");
  });

  it("只改权限时 H1 仍允许但旧 H2 拒绝；候选 SHA 漂移拒绝", () => {
    const cur = vec({ permissions: ["read:src/**"] });
    expect(checkWriteAuthorization({ grant: { grantId: "g-h1", scope: "H1" }, baseSnapshot: vec(), current: cur }).allowed).toBe(true);
    const h2 = checkWriteAuthorization({ grant: { grantId: "g-h2", scope: "H2" }, baseSnapshot: vec(), current: cur });
    expect(h2.allowed).toBe(false);
    expect(h2.code).toBe("PERMISSION_OR_PLAN_DRIFT");

    const drift = checkWriteAuthorization({
      grant: { grantId: "g-w", scope: "WRITE" }, baseSnapshot: vec(), current: vec(),
      approvedCandidateSha: "c".repeat(40), candidateSha: "d".repeat(40),
    });
    expect(drift.allowed).toBe(false);
    expect(drift.code).toBe("CANDIDATE_SHA_DRIFT");
  });

  it("已吊销 grantId 与过期许可拒绝", () => {
    expect(checkWriteAuthorization({ grant: { grantId: "g-w", scope: "WRITE" }, baseSnapshot: vec(), current: vec(), revokedGrantIds: ["g-w"] }).code).toBe("GRANT_REVOKED");
    expect(checkWriteAuthorization({ grant: { grantId: "g-w", scope: "WRITE" }, baseSnapshot: vec(), current: vec(), nowMs: 2000, expiresAtMs: 2000 }).code).toBe("GRANT_EXPIRED");
  });
});

describe("I03-C 无关资产复用证明", () => {
  it("输入/依赖/规则全不变才允许复用；任一变化即拒绝并说明原因", () => {
    const base = { assetId: "test-1", inputHashes: ["h1"], depHashes: ["d1"], ruleDigests: ["r1"] };
    expect(canReuseUnrelatedAsset(base, { ...base }).reusable).toBe(true);
    const r = canReuseUnrelatedAsset(base, { ...base, ruleDigests: ["r2"] });
    expect(r.reusable).toBe(false);
    expect(r.reasons.join(" ")).toMatch(/rule/i);
  });
});

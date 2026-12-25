// automation signing 配置块 Schema 测试（统筹执笔 2026-12-25）——测试受保护。
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { resolve, join } from "node:path";

const ROOT = resolve(import.meta.dirname, "..", "..");

describe("automation.config signing 块 Schema", () => {
  it("带 signing 通道声明的配置通过校验，未知角色拒绝", () => {
    const base = JSON.parse(readFileSync(join(ROOT, "config/automation.config.example.json"), "utf8"));
    const good = {
      ...base,
      signing: {
        botChannelId: "bot-main",
        syncWindowMs: 15000,
        channels: [
          { id: "bot-main", role: "bot-ingress", adapter: "t3-chat" },
          { id: "ctrl-main", role: "control-harness", adapter: "auto" },
        ],
      },
    };
    const p = join(ROOT, "scripts/tests/.tmp-signing-good.json");
    const p2 = join(ROOT, "scripts/tests/.tmp-signing-bad.json");
    require("node:fs").writeFileSync(p, JSON.stringify(good));
    try {
      const r = spawnSync(process.execPath, [join(ROOT, "scripts/validate-daemon-config.mjs"), "--config", p], { encoding: "utf8" });
      expect(r.status).toBe(0);

      const bad = { ...good, signing: { channels: [{ id: "x", role: "boss", adapter: "t3" }] } };
      require("node:fs").writeFileSync(p2, JSON.stringify(bad));
      const r2 = spawnSync(process.execPath, [join(ROOT, "scripts/validate-daemon-config.mjs"), "--config", p2], { encoding: "utf8" });
      expect(r2.status).toBe(1);
    } finally {
      require("node:fs").rmSync(p, { force: true });
      require("node:fs").rmSync(p2, { force: true });
    }
  });
});

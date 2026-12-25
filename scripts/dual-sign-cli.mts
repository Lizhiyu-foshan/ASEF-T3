// dual-sign 桥命令行包装（统筹操作，双通道同步签署）——供交互签署时调用，输出纯 JSON。
import { resolve } from "node:path";
import { createDualSigner } from "../packages/policy/src/dual-sign.ts";
import { createRealT3Transport } from "./lib/t3-sign-transport.mts";
import type { DualSignSpec, SignChoice } from "../packages/policy/src/dual-sign.ts";

const args = process.argv.slice(2);
const cmd = args[0] ?? "";
const opt = (k: string): string | undefined => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };

const stateDir = resolve(opt("--state-dir") ?? "reports/Swarm/A1-formal/signatures");
const bridge = createDualSigner({ transport: createRealT3Transport(), stateDir });

function out(v: unknown) { console.log(JSON.stringify(v, null, 2)); }

switch (cmd) {
  case "open": {
    const id = opt("--id")!;
    const kind = opt("--kind")!;
    const summary = opt("--summary")!;
    const digest = opt("--digest")!;
    const r = bridge.openGate({ decisionId: id, kind, summary, bindingDigest: digest } as DualSignSpec);
    out({ ...r, status: bridge.status(id) });
    break;
  }
  case "sign-oc": {
    const id = opt("--id")!;
    const choice = opt("--choice") as SignChoice;
    const quote = opt("--quote") ?? "";
    const r = bridge.signFromOpenCode(id, choice, quote);
    out({ ...r, status: bridge.status(id) });
    break;
  }
  case "sync-t3": {
    const id = opt("--id")!;
    const r = bridge.syncFromT3(id);
    out({ ...r, status: bridge.status(id) });
    break;
  }
  case "status": {
    out(bridge.status(opt("--id")!));
    break;
  }
  default:
    console.error("Usage: dual-sign-cli open|sign-oc|sync-t3|status --state-dir <dir> ...");
    process.exit(2);
}

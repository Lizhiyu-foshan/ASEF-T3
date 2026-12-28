// D01 配置校验器：automation.config 与 daemon.config 的 Schema＋跨字段策略约束。
// 只读校验；支持 CLI 调用（node scripts/validate-daemon-config.mjs --config <path> [--type automation|daemon]）与 import。
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const requireFromContracts = createRequire(resolve(ROOT, "packages/contracts/package.json"));
const ajvModule = requireFromContracts("ajv");
const Ajv = ajvModule.default ?? ajvModule;
const ajv = new Ajv({ allErrors: true, strict: false });

const CAP_ORDER = ["EXPORT_ONLY", "PR_ONLY", "STAGING", "PRODUCTION"];

function loadSchema(kind) {
  const name = kind === "automation" ? "automation.config.schema.json" : "daemon.config.schema.json";
  return JSON.parse(readFileSync(resolve(ROOT, "config", name), "utf8"));
}

/**
 * @param {"automation"|"daemon"} kind
 * @param {unknown} config
 * @param {{ projectDeliveryTarget?: string }} [opts]
 */
export function validateDaemonConfigObject(kind, config, opts = {}) {
  const errors = [];
  const schema = loadSchema(kind);
  const validate = (schema.$id ? ajv.getSchema(schema.$id) : undefined) ?? ajv.compile(schema);
  const ok = validate(config);
  if (!ok) {
    for (const e of validate.errors ?? []) {
      errors.push(`${e.instancePath || "/"} ${e.message ?? "schema error"}`);
    }
    return { ok: false, kind, errors };
  }
  const c = config;

  if (kind === "automation") {
    // 唯一 source id
    const seen = new Set();
    for (const s of c.sources) {
      if (seen.has(s.id)) errors.push(`/sources duplicate id: ${s.id}`);
      seen.add(s.id);
      if (s.kind === "bot" && !s.connection_ref) errors.push(`/sources (${s.id}) bot requires connection_ref`);
      if (s.kind === "directory" && !s.root_ref) errors.push(`/sources (${s.id}) directory requires root_ref`);
      if (s.kind === "github" && !s.repository_ref) errors.push(`/sources (${s.id}) github requires repository_ref`);
    }
    // isolated 并行必须有 H1 基线修订批准引用，且写者上限 >= 2
    if (c.parallel.mode === "isolated") {
      if (!c.parallel.h1_baseline_approval_ref) {
        errors.push("/parallel.h1_baseline_approval_ref required when parallel.mode is isolated (H1 baseline revision)");
      }
      if (c.parallel.max_isolated_writers < 2) {
        errors.push("/parallel.max_isolated_writers must be >= 2 when mode is isolated");
      }
    }
    // route_by_step 引用的额外角色若不存在于内建四角色，则须在 extra_profiles 定义
    const builtin = new Set(["implementer", "reviewer", "auditor", "coordinator"]);
    const extra = new Set(Object.keys(c.extra_profiles ?? {}));
    for (const [step, role] of Object.entries(c.route_by_step)) {
      if (!builtin.has(role) && !extra.has(role)) {
        errors.push(`/route_by_step.${step} unknown role '${role}' (not builtin or extra_profiles)`);
      }
    }
    if (opts.projectDeliveryTarget && CAP_ORDER.indexOf(c.delivery_cap) > CAP_ORDER.indexOf(opts.projectDeliveryTarget)) {
      errors.push(`delivery_cap ${c.delivery_cap} exceeds project delivery target ${opts.projectDeliveryTarget}`);
    }
  } else {
    if (c.host !== "127.0.0.1") errors.push("/host must be 127.0.0.1 (loopback only)");
    if (opts.projectDeliveryTarget && CAP_ORDER.indexOf(c.delivery_cap) > CAP_ORDER.indexOf(opts.projectDeliveryTarget)) {
      errors.push(`delivery_cap ${c.delivery_cap} exceeds project delivery target ${opts.projectDeliveryTarget}`);
    }
  }

  return { ok: errors.length === 0, kind, errors };
}

function runCli(argv) {
  let configPath = null;
  let type = null;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--config") { configPath = argv[++i]; continue; }
    if (a === "--type") { type = argv[++i]; continue; }
    console.error(`unknown argument: ${a}`);
    process.exit(2);
  }
  if (!configPath) {
    console.error("Usage: node scripts/validate-daemon-config.mjs --config <path> [--type automation|daemon]");
    process.exit(2);
  }
  let cfg;
  try {
    cfg = JSON.parse(readFileSync(resolve(ROOT, configPath), "utf8"));
  } catch (e) {
    console.error(`FAIL: cannot read config: ${e.message}`);
    process.exit(1);
  }
  const kind = type ?? (cfg?.schema_version === "asef.automation/v1" ? "automation" : cfg?.schema_version === "asef.daemon/v1" ? "daemon" : null);
  if (kind !== "automation" && kind !== "daemon") {
    console.error("FAIL: cannot infer --type (expected schema_version asef.automation/v1 or asef.daemon/v1)");
    process.exit(1);
  }
  const r = validateDaemonConfigObject(kind, cfg);
  if (!r.ok) {
    for (const e of r.errors) console.log(`ERROR: ${e}`);
    console.log("FAIL: daemon/automation config validation failed");
    process.exit(1);
  }
  console.log(`PASS: ${kind} config conforms to schema and policy constraints`);
  process.exit(0);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  runCli(process.argv.slice(2));
}

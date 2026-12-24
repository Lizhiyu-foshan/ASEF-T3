import { normalizeEnvelopeForIntake } from "../packages/intake/src/normalize";
import { validateSignalAuto } from "../packages/intake/src/validate";
const AT = "2026-12-23T01:00:00Z";
const digestOf = (s: string) => "sha256:" + createHash("sha256").update(s, "utf8").digest("hex");
import { createHash } from "node:crypto";
const envelope = {
  schema_version: "asef.signal/v2", project_id: "t3-asef-m86", source_instance: "docs",
  operation: "UPSERT", occurred_at: AT, received_at: AT, actor_ref: "coordinator", classification: "internal",
  signal_id: "probe", source: "REQUIREMENT_DOC", source_object_id: "login-req",
  source_revision: "2", delivery_id: "probe-2", content_hash: digestOf("login-prd-v2"),
  links: ["github:T3-Test#2"],
  document: { title: "登录", status: "APPROVED", approval_ref: "approval-2", snapshot_ref: "snap-2",
    snapshot_sha256: digestOf("login-prd-v2"), locator: "§1", clause_id: "LOGIN-REQ-1",
    excerpt: "单击登录 3 秒内成功页且仅一次请求" },
};
const { transport } = normalizeEnvelopeForIntake(envelope);
console.log("transport content_hash:", transport.content_hash);
const v = validateSignalAuto(transport);
console.log("valid:", v.ok, "schema:", (v as { schema?: string }).schema, "errors:", JSON.stringify((v as { errors?: string[] }).errors ?? []));

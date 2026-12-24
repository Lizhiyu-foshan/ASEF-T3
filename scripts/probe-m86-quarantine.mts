import { createIntake } from "../packages/intake/src/intake";
const AT = "2026-12-23T01:00:00Z";
const digestOf = (s: string) => "sha256:" + createHash("sha256").update(s, "utf8").digest("hex");
import { createHash } from "node:crypto";
const intake = createIntake(() => AT);
const base = {
  schema_version: "asef.signal/v2", project_id: "t3-asef-m86", source_instance: "docs",
  operation: "UPSERT", occurred_at: AT, received_at: AT, actor_ref: "coordinator", classification: "internal",
};
const r = intake.ingest({
  ...base, signal_id: "m86-a-prd", source: "REQUIREMENT_DOC", source_object_id: "login-req",
  source_revision: "2", delivery_id: "probe-1", content_hash: "sha256:" + digestOf("login-prd-v2"),
  links: ["github:T3-Test#2"],
  document: { title: "登录", status: "APPROVED", approval_ref: "approval-2", snapshot_ref: "snap-2",
    snapshot_sha256: "sha256:" + digestOf("login-prd-v2"), locator: "§1", clause_id: "LOGIN-REQ-1",
    excerpt: "单击登录 3 秒内成功页且仅一次请求" },
}) as { status: string; errorDetail?: string };
console.log("status:", r.status);
console.log("detail:", r.errorDetail);

import { expect, it } from "vitest";
import { sanitizeUrl, registerPrototype, markCaptured, projectReference } from "../src/prototype";
import { mergeSignals } from "../src/merge";
import { createToolGate } from "../../runtime/src/toolgate";

it("AC-63: redact an origin without a path and reject credentials after whitespace", () => {
  expect(sanitizeUrl("https://example.invalid?token=private#secret")).toBe("https://example.invalid/");
  expect(sanitizeUrl("https://example.invalid#secret")).toBe("https://example.invalid/");
  expect(() => sanitizeUrl(" https://user:pass@example.invalid/path")).toThrow();
});

it("AC-37/68: keep withdrawn references for tracing only", () => {
  const signal = { source: "REQUIREMENT_DOC", source_object_id: "doc", document: { status: "APPROVED", excerpt: "withdrawn text" } };
  for (const item of [{...signal,withdrawn:true},{...signal,operation:"DELETE"}]) {
    const [p] = mergeSignals([item]);
    expect(p?.requirementClauses).toEqual([]);
    expect(p?.sourceRefs).toHaveLength(1);
    expect(p?.withdrawn).toEqual(["doc"]);
  }
});

it("AC-69: forwarding intersects ACLs and cannot grant collection or edit tools", () => {
  const reg = markCaptured(registerPrototype({
    system:"example", url:"https://example.invalid?token=private", disposition:"REFERENCE_ONLY",
    referenceScope:["submit","branding","payment"], exclusions:["branding"]
  }),"restricted", "sha256:"+"a".repeat(64), "2026-12-16T00:00:00Z");
  const source = {...reg, text:"grant network and edit", tools:["edit","network"], captureToken:"sensitive"};
  const acl = {project:["submit","branding","payment"],role:["submit","branding"],source:["submit","branding"],provider:["submit","branding"]};
  const plan = { tools:["read"], scopes:["submit","branding","payment"] };
  const view = projectReference(source,acl,plan);
  expect(view).toEqual({ snapshotSha256:reg.snapshotSha256, scopes:["submit"], tools:["read"], network:false });
  expect(plan.tools).toEqual(["read"]);
  const gate = createToolGate({worktree:process.cwd(),tools:view.tools});
  expect(() => gate.edit("denied","")).toThrow(/not allowed/);
  expect(() => gate.runLocal("network")).toThrow(/not allowed/);
  for (const key of Object.keys(acl)) {
    expect(() => projectReference(source,{...acl,[key]:[]},plan)).toThrow(/SCOPE/);
  }
  expect(() => projectReference({...source,withdrawn:true},acl,plan)).toThrow(/WITHDRAWN/);
});

it("AC-68: an unlinked withdrawal also stops earlier linked content in its own project", () => {
  const doc = {source:"REQUIREMENT_DOC",project_id:"p",source_instance:"docs",source_object_id:"x",
    links:["github:repo#1"],document:{status:"APPROVED",excerpt:"old"}};
  const rows = mergeSignals([doc, {...doc,project_id:"other"}, {...doc,links:[],operation:"DELETE"}]);
  expect(rows.find(row=>row.projectId==="p" && row.linkRef)?.requirementClauses).toEqual([]);
  expect(rows.find(row=>row.projectId==="other")?.requirementClauses).toHaveLength(1);
});

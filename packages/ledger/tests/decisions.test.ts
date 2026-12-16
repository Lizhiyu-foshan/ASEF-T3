import { expect, it } from "vitest";
import { openLedger } from "../src/ledger";
import { openQuestion, answer, revoke, consumePlan } from "../src/decisions";
import { mergeSignals } from "../../intake/src/merge";

const now = "2026-12-16T01:00:00Z", expiresUtc = "2026-12-16T02:00:00Z";
const owner = { principal:"alice",role:"owner" };
const base = { id:"q", project:"p", revision:2, contractHash:"sha256:"+"1".repeat(64), expiresUtc, ...owner };
const h2 = {...base,gate:"H2" as const,planHash:"sha256:"+"2".repeat(64), action:"push", target:"repo/branch"};
const approval = {choice:"APPROVE" as const,reason:"reviewed"};

it("AC-08/43: bind native id, identity, role, digest, revision, action and target; consume once", () => {
  const db = openLedger(":memory:");
  const hash = openQuestion(db,h2,now);
  expect(() => consumePlan(db,h2,now)).toThrow();
  for (const actor of [{...owner,principal:"bob"},{...owner,role:"guest"}]) {
    expect(() => answer(db,"q",hash,actor,approval,now)).toThrow();
  }
  expect(() => answer(db,"q","wrong",owner,approval,now)).toThrow();
  expect(() => answer(db,"q",hash,owner,approval,expiresUtc)).toThrow();
  answer(db,"q",hash,owner,approval,now);
  expect(() => answer(db,"q",hash,owner,approval,now)).toThrow();
  for (const change of [{revision:3},{action:"merge"},{target:"repo/other"},{project:"other"},{planHash:"old"}]) {
    expect(() => consumePlan(db,{...h2,...change},now)).toThrow();
  }
  expect(() => consumePlan(db,h2,expiresUtc)).toThrow();
  consumePlan(db,h2,now);
  expect(() => consumePlan(db,h2,now)).toThrow();
  expect(db.getEvidence("decision:q").map(e=>e.type)).toEqual(["QUESTION","ANSWER","CONSUMED"]);
});

it("AC-43: withdrawal and competing writes cannot replace the first valid answer", () => {
  const db = openLedger(":memory:");
  const hash = openQuestion(db,h2,now);
  answer(db,"q",hash,owner,approval,now);
  expect(() => db.appendEvidence("decision:q","ANSWER","bob",{},now,1)).toThrow();
  revoke(db,"q",owner,now);
  expect(() => consumePlan(db,h2,now)).toThrow();
  expect(() => answer(db,"q",hash,owner,approval,now)).toThrow();
});

it("AC-66: record H1 choices against conflicting evidence; only adoption creates a criterion", () => {
  const digest="sha256:"+"3".repeat(64);
  const signal={project_id:"p",links:["github:repo#1"],topicTag:"submit",document:{status:"APPROVED"},content_hash:digest,source_revision:"1"};
  const [proposal]=mergeSignals([
    {...signal,signal_id:"a",source:"MINUTES",directive:"single"},
    {...signal,signal_id:"b",source:"REQUIREMENT_DOC",directive:"double"},
    {...signal,signal_id:"c",source:"REFERENCE_PROTOTYPE",prototype:{system:"sample",snapshotSha256:digest,observed:"third"}}
  ]);
  expect(proposal?.h1Required).toBe(true);
  const q = {...base,gate:"H1" as const,proposalHash:"sha256:"+"4".repeat(64),snapshotSha256:digest,scope:"submit",
    sourceRefs:proposal!.sourceRefs.map(s=>s.signalId)};
  const criterion={given:"ready",when:"click",then:"one submission"};
  for(const choice of ["ADOPT","ADAPT","EXCLUDE","DEFER"] as const){
    const db=openLedger(":memory:");
    const hash=openQuestion(db,q,now);
    const adopt=choice==="ADOPT"||choice==="ADAPT";
    expect(()=>answer(db,"q",hash,owner,{choice,reason:"reviewed",criterion:adopt?undefined:criterion},now)).toThrow();
    const record=answer(db,"q",hash,owner,{choice,reason:"reviewed",criterion:adopt?criterion:undefined},now);
    expect(record.criterion).toEqual(adopt?criterion:undefined);
    expect(JSON.parse(db.getEvidence("decision:q")[1]!.payload)).toMatchObject({choice,reason:"reviewed",questionHash:hash});
    expect(()=>consumePlan(db,h2,now)).toThrow();
  }
});

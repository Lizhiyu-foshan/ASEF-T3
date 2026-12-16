import type { LedgerDb } from "./ledger";

// Only the trusted adapter supplies the verified native principal, role and clock.
// A user-provided name, page content or URL is never an identity credential.
type Identity = { principal: string; role: string };
type Binding = Identity & {
  id: string;
  project: string;
  revision: number;
  contractHash: string;
  expiresUtc: string;
};
export type PlanQuestion = Binding & {
  gate: "H2";
  planHash: string;
  action: string;
  target: string;
};
export type ReferenceQuestion = Binding & {
  gate: "H1";
  proposalHash: string;
  snapshotSha256: string;
  sourceRefs: readonly string[];
  scope: string;
};
type Question = PlanQuestion | ReferenceQuestion;
type Criterion = { given: string; when: string; then: string };
type Answer = {
  choice: "ADOPT" | "ADAPT" | "EXCLUDE" | "DEFER" | "APPROVE" | "REJECT";
  reason: string;
  criterion?: Criterion;
};

const nonempty = (s: string): boolean => typeof s === "string" && s.trim().length > 0;
const digest = (s: string): boolean => /^sha256:[a-f0-9]{64}$/.test(s);
const stream = (id: string): string => "decision:" + id;

function checkTime(q: Question, at: string, since: string): void {
  const now = Date.parse(at);
  if (!(now >= Date.parse(since) && now < Date.parse(q.expiresUtc))) throw new Error("DECISION_EXPIRED");
}

function verifyActor(q: Question, actor: Identity): void {
  if (actor.principal !== q.principal || actor.role !== q.role) throw new Error("DECISION_UNAUTHORIZED");
}

/** The event hash binds the native question ID to its exact scope and version. */
export function openQuestion(db: LedgerDb, q: Question, at: string): string {
  if (![q.id, q.project, q.principal, q.role].every(nonempty) || !digest(q.contractHash) ||
      !Number.isSafeInteger(q.revision) || q.revision < 1) throw new Error("INVALID_BINDING");
  checkTime(q, at, at);
  const common = { id:q.id, project:q.project, revision:q.revision, contractHash:q.contractHash,
    expiresUtc:q.expiresUtc, principal:q.principal, role:q.role };
  let payload: Question;
  if (q.gate === "H1") {
    if (!digest(q.proposalHash) || !digest(q.snapshotSha256) || !nonempty(q.scope) ||
        !q.sourceRefs.length || !q.sourceRefs.every(nonempty)) throw new Error("INVALID_PROPOSAL");
    payload = { ...common, gate:q.gate, proposalHash:q.proposalHash, snapshotSha256:q.snapshotSha256,
      scope:q.scope, sourceRefs:[...new Set(q.sourceRefs)].sort() };
  } else if (q.gate === "H2" && digest(q.planHash) && nonempty(q.action) && nonempty(q.target)) {
    payload = { ...common, gate:q.gate, planHash:q.planHash, action:q.action, target:q.target };
  } else throw new Error("INVALID_PLAN");
  return db.appendEvidence(stream(q.id), "QUESTION", "ledger", payload, at, 0).event_hash;
}

function load(db: LedgerDb, id: string) {
  const events = db.getEvidence(stream(id));
  const first = events[0];
  if (first?.type !== "QUESTION") throw new Error("UNKNOWN_QUESTION");
  return { events, first, question: JSON.parse(first.payload) as Question };
}

export function answer(db: LedgerDb, id: string, questionHash: string, actor: Identity,
                       input: Answer, at: string): Answer {
  const { events, first, question } = load(db,id);
  if (events.length !== 1 || first.event_hash !== questionHash) throw new Error("STALE_QUESTION");
  verifyActor(question,actor);
  checkTime(question,at,first.occurred_utc);
  const { choice, reason, criterion } = input;
  const choices = question.gate === "H1" ? ["ADOPT","ADAPT","EXCLUDE","DEFER"] : ["APPROVE","REJECT"];
  if (!choices.includes(choice) || !nonempty(reason)) throw new Error("INVALID_ANSWER");
  const record: Answer = { choice, reason };
  if (choice === "ADOPT" || choice === "ADAPT") {
    if (!criterion || ![criterion.given,criterion.when,criterion.then].every(nonempty)) {
      throw new Error("CRITERION_REQUIRED");
    }
    const { given, when, then } = criterion;
    record.criterion = { given, when, then };
  } else if (criterion !== undefined) throw new Error("UNAPPROVED_CRITERION");
  db.appendEvidence(stream(id), "ANSWER", actor.principal, { ...record, questionHash, role:actor.role }, at, 1);
  return record;
}

export function revoke(db: LedgerDb, id: string, actor: Identity, at: string): void {
  const { events, question } = load(db,id);
  verifyActor(question,actor);
  const last = events[events.length-1]!;
  if (!["QUESTION","ANSWER"].includes(last.type) || !(Date.parse(at) >= Date.parse(last.occurred_utc))) {
    throw new Error("DECISION_CLOSED");
  }
  db.appendEvidence(stream(id), "REVOKED", actor.principal, {role:actor.role}, at, events.length);
}

/** Last local check after policy evaluation. Does not dispatch any action. */
export function consumePlan(db: LedgerDb, current: PlanQuestion, at: string): void {
  const { events, first, question } = load(db,current.id);
  const decision = events[1];
  if (question.gate !== "H2" || decision?.type !== "ANSWER" || events.length !== 2 ||
      Object.entries(question).some(([k,v]) => current[k as keyof PlanQuestion] !== v)) {
    throw new Error("OUT_OF_SCOPE");
  }
  const record = JSON.parse(decision.payload);
  if (record.choice !== "APPROVE" || record.questionHash !== first.event_hash) throw new Error("NOT_APPROVED");
  verifyActor(question, {principal:decision.actor, role:record.role});
  checkTime(question, at, decision.occurred_utc);
  db.appendEvidence(stream(current.id), "CONSUMED", "ledger", { decisionHash:decision.event_hash }, at, 2);
}

export type NoticePhase = "RUNNING" | "WAITING";

export interface NoticeRecord {
  noticeId: string;
  subject: string;
  factsDigest: string;
  phase: NoticePhase;
  waitingOn?: string;
  publishedAt: string;
}

export interface SubjectReport {
  subject: string;
  phase: NoticePhase;
  waitingOn?: string;
  lastFactsDigest: string;
  noticeCount: number;
}

export type Channel = "PRIVATE" | "BOT" | "ISSUE" | "HISTORY";

export interface InboundEvent {
  eventId: string;
  channel: Channel;
  subject: string;
  factsDigest: string;
  originNoticeId?: string;
  at: string;
}

export type IngestOutcome =
  | { ok: true; action: "CORRELATED"; noticeId: string }
  | { ok: true; action: "IGNORED_PRIVATE" }
  | { ok: true; action: "IGNORED_ECHO"; reason: "SELF_WRITEBACK" | "KNOWN_FACTS" }
  | { ok: false; code: "INVALID_EVENT" };

export interface ObservationLedger {
  notice(
    subject: string,
    factsDigest: string,
    phase: NoticePhase,
    opts?: { waitingOn?: string; at?: string },
  ):
    | { ok: true; notice: NoticeRecord; first: boolean }
    | { ok: false; code: "NO_NEW_FACTS" | "INVALID_PHASE" | "INVALID_INPUT" };
  report(subject: string):
    | { ok: true; report: SubjectReport }
    | { ok: false; code: "UNKNOWN_SUBJECT" };
  ingest(ev: InboundEvent): IngestOutcome;
}

export interface TicketTransport {
  publish(ticketId: string, commentDigest: string): { receipt: string } | { receiptLost: true };
  readback(ticketId: string): readonly string[];
}

export interface TicketStore {
  load(): TicketCommentState[];
  save(rows: readonly TicketCommentState[]): void;
}

export type TicketCommentState = {
  ticketId: string;
  commentDigest: string;
  key: string;
  state: "PENDING" | "UNKNOWN" | "SETTLED";
  publishAttempts: number;
  settledAt?: string;
};

export interface TicketBridge {
  comment(ticketId: string, commentDigest: string):
    | { ok: true; result: "SETTLED" | "UNKNOWN"; comment: TicketCommentState }
    | { ok: false; code: "ALREADY_SETTLED" | "RECONCILE_REQUIRED" | "INVALID_INPUT" };
  reconcile(ticketId: string, commentDigest: string):
    | { ok: true; comment: TicketCommentState }
    | { ok: false; code: "UNKNOWN_COMMENT" | "INVALID_INPUT" };
  close(ticketId: string): { ok: true } | { ok: false; code: "UNSETTLED_COMMENTS" };
  comments(ticketId: string): readonly TicketCommentState[];
}

export type IncidentStatus = "OPEN" | "FIXED_ACCEPTED" | "RELEASED";

export interface IncidentRecord {
  incidentId: string;
  patternDigest: string;
  artifactId: string;
  status: IncidentStatus;
  filedAt: string;
  fix?: { fixArtifactId: string; acceptedAt: string };
  release?: { sha256: string; releasedAt: string };
  recovery?: { recoveredAt: string; evidenceDigest: string };
}

export interface IncidentLedger {
  fileIncident(i: { incidentId: string; patternDigest: string; artifactId: string; at: string }):
    { ok: true } | { ok: false; code: "DUPLICATE_INCIDENT" | "INVALID_INPUT" };
  linkFix(incidentId: string, fix: { fixArtifactId: string; acceptedAt: string }):
    { ok: true } | { ok: false; code: "UNKNOWN_INCIDENT" | "ALREADY_FIXED" };
  markReleased(incidentId: string, rel: { sha256: string; releasedAt: string }):
    { ok: true } | { ok: false; code: "UNKNOWN_INCIDENT" | "NOT_FIXED" | "ALREADY_RELEASED" };
  recordRecovery(incidentId: string, rec: { recoveredAt: string; evidenceDigest: string }):
    { ok: true } | { ok: false; code: "UNKNOWN_INCIDENT" | "ALREADY_RECOVERED" };
  recurrence(r: { incidentId: string; artifactId: string; at: string }):
    | { ok: true; recurrenceOf: string; newIncidentId: string }
    | { ok: false; code: "NO_PRIOR_INCIDENT" | "PRIOR_NOT_RESOLVED" | "INVALID_INPUT" };
  history(incidentId: string):
    | { ok: true; original: IncidentRecord; recurrences: readonly IncidentRecord[] }
    | { ok: false; code: "UNKNOWN_INCIDENT" };
}

function factKey(subject: string, factsDigest: string): string {
  return JSON.stringify([subject, factsDigest]);
}

function publicationKey(subject: string, factsDigest: string, phase: NoticePhase): string {
  return JSON.stringify([subject, factsDigest, phase]);
}

export function createObservationLedger(): ObservationLedger {
  const notices = new Map<string, NoticeRecord>();
  const subjects = new Map<string, NoticeRecord[]>();
  const publications = new Set<string>();
  const knownFacts = new Set<string>();
  let sequence = 0;

  const ledger: ObservationLedger = {
    notice(subject, factsDigest, phase, opts) {
      if (subject === "" || factsDigest === "") {
        return { ok: false, code: "INVALID_INPUT" };
      }
      if (phase === "WAITING" && !opts?.waitingOn) {
        return { ok: false, code: "INVALID_PHASE" };
      }

      const publication = publicationKey(subject, factsDigest, phase);
      if (publications.has(publication)) {
        return { ok: false, code: "NO_NEW_FACTS" };
      }

      const subjectNotices = subjects.get(subject);
      const record: NoticeRecord = {
        noticeId: `n-${String(++sequence).padStart(4, "0")}`,
        subject,
        factsDigest,
        phase,
        ...(opts?.waitingOn !== undefined ? { waitingOn: opts.waitingOn } : {}),
        publishedAt: opts?.at ?? "",
      };

      notices.set(record.noticeId, record);
      publications.add(publication);
      knownFacts.add(factKey(subject, factsDigest));
      if (subjectNotices) {
        subjectNotices.push(record);
      } else {
        subjects.set(subject, [record]);
      }
      return { ok: true, notice: { ...record }, first: subjectNotices === undefined };
    },

    report(subject) {
      const subjectNotices = subjects.get(subject);
      const latest = subjectNotices?.[subjectNotices.length - 1];
      if (!subjectNotices || !latest) {
        return { ok: false, code: "UNKNOWN_SUBJECT" };
      }
      return {
        ok: true,
        report: {
          subject,
          phase: latest.phase,
          ...(latest.waitingOn !== undefined ? { waitingOn: latest.waitingOn } : {}),
          lastFactsDigest: latest.factsDigest,
          noticeCount: subjectNotices.length,
        },
      };
    },

    ingest(ev) {
      if (ev.eventId === "" || ev.subject === "" || ev.factsDigest === "") {
        return { ok: false, code: "INVALID_EVENT" };
      }
      if (ev.channel === "PRIVATE") {
        return { ok: true, action: "IGNORED_PRIVATE" };
      }
      if (ev.originNoticeId !== undefined) {
        const origin = notices.get(ev.originNoticeId);
        if (!origin) {
          return { ok: false, code: "INVALID_EVENT" };
        }
        if (origin.subject === ev.subject && origin.factsDigest === ev.factsDigest) {
          return { ok: true, action: "IGNORED_ECHO", reason: "SELF_WRITEBACK" };
        }
      }
      if (knownFacts.has(factKey(ev.subject, ev.factsDigest))) {
        return { ok: true, action: "IGNORED_ECHO", reason: "KNOWN_FACTS" };
      }

      const correlated = ledger.notice(ev.subject, ev.factsDigest, "RUNNING", { at: ev.at });
      if (!correlated.ok) {
        throw new Error("A new inbound fact must produce a notification");
      }
      return { ok: true, action: "CORRELATED", noticeId: correlated.notice.noticeId };
    },
  };

  return ledger;
}

export function createTicketBridge(
  transport: TicketTransport,
  opts?: { store?: TicketStore },
): TicketBridge {
  const rows = new Map<string, TicketCommentState>();
  const store = opts?.store;
  if (store) {
    for (const row of store.load()) {
      rows.set(row.key, { ...row });
    }
  }

  function persist(): void {
    store?.save([...rows.values()].map((row) => ({ ...row })));
  }

  function publish(row: TicketCommentState): TicketCommentState {
    row.publishAttempts += 1;
    const outcome = transport.publish(row.ticketId, row.commentDigest);
    row.state = "receipt" in outcome ? "SETTLED" : "UNKNOWN";
    persist();
    return row;
  }

  return {
    comment(ticketId, commentDigest) {
      if (ticketId === "" || commentDigest === "") {
        return { ok: false, code: "INVALID_INPUT" };
      }
      const key = `${ticketId}:${commentDigest}`;
      const existing = rows.get(key);
      if (existing?.state === "SETTLED") {
        return { ok: false, code: "ALREADY_SETTLED" };
      }
      if (existing) {
        return { ok: false, code: "RECONCILE_REQUIRED" };
      }

      const row: TicketCommentState = {
        ticketId,
        commentDigest,
        key,
        state: "PENDING",
        publishAttempts: 0,
      };
      rows.set(key, row);
      persist();
      const result = publish(row);
      return { ok: true, result: result.state === "SETTLED" ? "SETTLED" : "UNKNOWN", comment: { ...result } };
    },

    reconcile(ticketId, commentDigest) {
      if (ticketId === "" || commentDigest === "") {
        return { ok: false, code: "INVALID_INPUT" };
      }
      const key = `${ticketId}:${commentDigest}`;
      const row = rows.get(key);
      if (!row) {
        return { ok: false, code: "UNKNOWN_COMMENT" };
      }
      if (row.state === "SETTLED") {
        return { ok: true, comment: { ...row } };
      }

      if (transport.readback(ticketId).includes(commentDigest)) {
        row.state = "SETTLED";
        persist();
        return { ok: true, comment: { ...row } };
      }
      return { ok: true, comment: { ...publish(row) } };
    },

    close(ticketId) {
      for (const row of rows.values()) {
        if (row.ticketId === ticketId && row.state !== "SETTLED") {
          return { ok: false, code: "UNSETTLED_COMMENTS" };
        }
      }
      return { ok: true };
    },

    comments(ticketId) {
      return [...rows.values()]
        .filter((row) => row.ticketId === ticketId)
        .map((row) => ({ ...row }));
    },
  };
}

function copyIncident(record: IncidentRecord): IncidentRecord {
  return {
    ...record,
    ...(record.fix ? { fix: { ...record.fix } } : {}),
    ...(record.release ? { release: { ...record.release } } : {}),
    ...(record.recovery ? { recovery: { ...record.recovery } } : {}),
  };
}

export function createIncidentLedger(): IncidentLedger {
  const incidents = new Map<string, IncidentRecord>();
  const recurrences = new Map<string, string[]>();

  return {
    fileIncident(i) {
      if (i.incidentId === "" || i.patternDigest === "" || i.artifactId === "" || i.at === "") {
        return { ok: false, code: "INVALID_INPUT" };
      }
      if (incidents.has(i.incidentId)) {
        return { ok: false, code: "DUPLICATE_INCIDENT" };
      }
      incidents.set(i.incidentId, {
        incidentId: i.incidentId,
        patternDigest: i.patternDigest,
        artifactId: i.artifactId,
        status: "OPEN",
        filedAt: i.at,
      });
      return { ok: true };
    },

    linkFix(incidentId, fix) {
      const incident = incidents.get(incidentId);
      if (!incident) {
        return { ok: false, code: "UNKNOWN_INCIDENT" };
      }
      if (incident.fix) {
        return { ok: false, code: "ALREADY_FIXED" };
      }
      incident.fix = { ...fix };
      incident.status = "FIXED_ACCEPTED";
      return { ok: true };
    },

    markReleased(incidentId, rel) {
      const incident = incidents.get(incidentId);
      if (!incident) {
        return { ok: false, code: "UNKNOWN_INCIDENT" };
      }
      if (!incident.fix) {
        return { ok: false, code: "NOT_FIXED" };
      }
      if (incident.release) {
        return { ok: false, code: "ALREADY_RELEASED" };
      }
      incident.release = { ...rel };
      incident.status = "RELEASED";
      return { ok: true };
    },

    recordRecovery(incidentId, rec) {
      const incident = incidents.get(incidentId);
      if (!incident) {
        return { ok: false, code: "UNKNOWN_INCIDENT" };
      }
      if (incident.recovery) {
        return { ok: false, code: "ALREADY_RECOVERED" };
      }
      incident.recovery = { ...rec };
      return { ok: true };
    },

    recurrence(r) {
      if (r.incidentId === "" || r.artifactId === "") {
        return { ok: false, code: "INVALID_INPUT" };
      }
      const prior = incidents.get(r.incidentId);
      if (!prior) {
        return { ok: false, code: "NO_PRIOR_INCIDENT" };
      }
      if (prior.status === "OPEN") {
        return { ok: false, code: "PRIOR_NOT_RESOLVED" };
      }

      const children = recurrences.get(r.incidentId) ?? [];
      const newIncidentId = `${r.incidentId}-r${children.length + 1}`;
      incidents.set(newIncidentId, {
        incidentId: newIncidentId,
        patternDigest: prior.patternDigest,
        artifactId: r.artifactId,
        status: "OPEN",
        filedAt: r.at,
      });
      children.push(newIncidentId);
      recurrences.set(r.incidentId, children);
      return { ok: true, recurrenceOf: r.incidentId, newIncidentId };
    },

    history(incidentId) {
      const original = incidents.get(incidentId);
      if (!original) {
        return { ok: false, code: "UNKNOWN_INCIDENT" };
      }
      return {
        ok: true,
        original: copyIncident(original),
        recurrences: (recurrences.get(incidentId) ?? []).map((id) => {
          const recurrence = incidents.get(id);
          if (!recurrence) {
            throw new Error("Recurrence history is inconsistent");
          }
          return copyIncident(recurrence);
        }),
      };
    },
  };
}

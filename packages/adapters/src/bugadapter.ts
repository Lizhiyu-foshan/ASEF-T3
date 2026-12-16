export interface BugEvent {
  bugId: string;
  deliveryId: string;
  source: "user" | "bot" | "backfill";
  action: "opened" | "commented" | "closed" | "reopened";
  occurredAt: string;
  note?: string;
}

export interface BugTimelineEntry {
  action: BugEvent["action"];
  source: BugEvent["source"];
  occurredAt: string;
  note?: string;
}

export interface BugLifecycle {
  bugId: string;
  currentState: "open" | "closed" | "reopened";
  timeline: BugTimelineEntry[];
  echoCount: number;
  duplicateDeliveries: number;
}

const ISO_Z_PATTERN = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d+)?Z$/;

function parseIsoZ(value: string): number {
  const match = ISO_Z_PATTERN.exec(value);
  if (match === null) {
    throw Object.assign(new Error(`Invalid ISO-Z timestamp: ${value}`), { code: "BAD_TIMESTAMP" });
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const ms = Date.UTC(year, month - 1, day, hour, minute, second);
  const date = new Date(ms);
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day ||
    date.getUTCHours() !== hour ||
    date.getUTCMinutes() !== minute ||
    date.getUTCSeconds() !== second
  ) {
    throw Object.assign(new Error(`Invalid ISO-Z timestamp: ${value}`), { code: "BAD_TIMESTAMP" });
  }
  return ms;
}

export function bugLifecycle(events: BugEvent[]): BugLifecycle {
  const seenDeliveries = new Set<string>();
  const accepted: Array<{ event: BugEvent; time: number; index: number }> = [];
  let duplicateDeliveries = 0;

  for (let index = 0; index < events.length; index += 1) {
    const event = events[index];
    if (event === undefined) {
      continue;
    }
    const time = parseIsoZ(event.occurredAt);
    if (seenDeliveries.has(event.deliveryId)) {
      duplicateDeliveries += 1;
      continue;
    }
    seenDeliveries.add(event.deliveryId);
    accepted.push({ event, time, index });
  }

  accepted.sort((a, b) => a.time - b.time || a.index - b.index);

  const timeline: BugTimelineEntry[] = [];
  let currentState: BugLifecycle["currentState"] = "open";
  let echoCount = 0;

  for (const { event } of accepted) {
    const entry: BugTimelineEntry = {
      action: event.action,
      source: event.source,
      occurredAt: event.occurredAt,
    };
    if (event.note !== undefined) {
      entry.note = event.note;
    }
    timeline.push(entry);

    if (event.source === "bot") {
      echoCount += 1;
      continue;
    }

    switch (event.action) {
      case "opened":
        currentState = "open";
        break;
      case "closed":
        currentState = "closed";
        break;
      case "reopened":
        currentState = "reopened";
        break;
      case "commented":
        break;
    }
  }

  return {
    bugId: events[0]?.bugId ?? "",
    currentState,
    timeline,
    echoCount,
    duplicateDeliveries,
  };
}

export function groupByBug(events: BugEvent[]): Map<string, BugLifecycle[]> {
  const grouped = new Map<string, BugEvent[]>();
  for (const event of events) {
    const bucket = grouped.get(event.bugId);
    if (bucket === undefined) {
      grouped.set(event.bugId, [event]);
    } else {
      bucket.push(event);
    }
  }

  const result = new Map<string, BugLifecycle[]>();
  for (const [bugId, bugEvents] of grouped) {
    result.set(bugId, [bugLifecycle(bugEvents)]);
  }
  return result;
}

export interface LogEvent {
  service: string;
  version: string;
  fingerprint: string;
  occurredAt: string;
  message: string;
}

export interface LogWindow {
  service: string;
  version: string;
  fingerprint: string;
  windowStart: string;
  windowEnd: string;
  count: number;
  samples: string[];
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

export function aggregateLogs(events: LogEvent[], windowMs: number): LogWindow[] {
  if (events.length === 0) {
    return [];
  }

  const groups = new Map<string, Array<{ event: LogEvent; time: number }>>();
  for (const event of events) {
    const time = parseIsoZ(event.occurredAt);
    const key = JSON.stringify([event.service, event.version, event.fingerprint]);
    const bucket = groups.get(key);
    if (bucket === undefined) {
      groups.set(key, [{ event, time }]);
    } else {
      bucket.push({ event, time });
    }
  }

  const windows: Array<{ window: LogWindow; startTime: number; order: number }> = [];
  let order = 0;
  for (const bucket of groups.values()) {
    bucket.sort((a, b) => a.time - b.time);
    let current: LogWindow | undefined;
    let startTime = 0;
    let lastTime = 0;

    for (const { event, time } of bucket) {
      if (current === undefined || time - lastTime > windowMs) {
        current = {
          service: event.service,
          version: event.version,
          fingerprint: event.fingerprint,
          windowStart: event.occurredAt,
          windowEnd: event.occurredAt,
          count: 0,
          samples: [],
        };
        startTime = time;
        windows.push({ window: current, startTime, order: order++ });
      }
      current.count += 1;
      current.windowEnd = event.occurredAt;
      if (current.samples.length < 3 && !current.samples.includes(event.message)) {
        current.samples.push(event.message);
      }
      lastTime = time;
    }
  }

  windows.sort((a, b) => a.startTime - b.startTime || a.order - b.order);
  return windows.map(({ window }) => window);
}

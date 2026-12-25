import { createHash } from "node:crypto";
import type {
  ConsoleApiOptions,
  ConsoleRequest,
  ConsoleResponse,
  ConsoleState,
} from "./types";

interface IdempotencyEntry {
  requestHash: string;
  response: ConsoleResponse;
}

function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const entries = Object.keys(record)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`);
  return `{${entries.join(",")}}`;
}

function normalizeHeaders(headers: Record<string, string> | undefined): Record<string, string> {
  const normalized: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers ?? {})) {
    normalized[key.toLowerCase()] = value;
  }
  return normalized;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function failure(status: number, code: string): ConsoleResponse {
  return { status, body: { ok: false, code } };
}

function notFound(): ConsoleResponse {
  return failure(404, "NOT_FOUND");
}

function cloneRecords<T extends object>(records: Record<string, T> | undefined): Record<string, T> {
  const clones: Record<string, T> = {};
  for (const [id, value] of Object.entries(records ?? {})) {
    clones[id] = { ...value };
  }
  return clones;
}

export function createInMemoryConsoleState(seed: Partial<ConsoleState> = {}): ConsoleState {
  return {
    capabilities: { name: "asef-console", ...seed.capabilities },
    sources: (seed.sources ?? []).map((source) => ({ ...source })),
    proposals: cloneRecords(seed.proposals),
    tasks: cloneRecords(seed.tasks),
    decisions: cloneRecords(seed.decisions),
  };
}

function handleGet(req: ConsoleRequest, state: ConsoleState): ConsoleResponse {
  if (req.path === "/capabilities") {
    return { status: 200, body: { ok: true, data: state.capabilities } };
  }
  if (req.path === "/sources") {
    return { status: 200, body: { ok: true, data: state.sources } };
  }

  const proposalMatch = /^\/proposals\/([^/:]+)$/.exec(req.path);
  const proposalId = proposalMatch?.[1];
  if (proposalId !== undefined) {
    const proposal = state.proposals[proposalId];
    return proposal ? { status: 200, body: { ok: true, data: proposal } } : notFound();
  }
  return notFound();
}

function handlePost(
  req: ConsoleRequest,
  state: ConsoleState,
  nowUtc: () => string,
  idempotencyKey: string | undefined,
): ConsoleResponse {
  if (req.path === "/signals") {
    const body = asRecord(req.body);
    const deliveryId = body?.deliveryId;
    const projectId = body?.projectId;
    if (
      !body ||
      !isNonEmptyString(deliveryId) ||
      !isNonEmptyString(projectId) ||
      !isNonEmptyString(idempotencyKey)
    ) {
      return failure(400, "IDEMPOTENCY_KEY_REQUIRED");
    }

    state.sources.push({
      id: deliveryId,
      projectId,
      deliveryId,
      payload: body.signal ?? body,
    });
    return {
      status: 200,
      body: { ok: true, receiptId: `rcpt-${deliveryId}`, status: "RECEIVED" },
    };
  }

  const messageMatch = /^\/proposals\/([^/:]+)\/messages$/.exec(req.path);
  const proposalId = messageMatch?.[1];
  if (proposalId !== undefined) {
    const proposal = state.proposals[proposalId];
    if (!proposal) return notFound();

    const body = asRecord(req.body) ?? {};
    if (body.expectedRevision !== proposal.revision) {
      return failure(409, "REVISION_CONFLICT");
    }
    const message = body.message;
    if (!isNonEmptyString(message)) {
      return failure(400, "BAD_REQUEST");
    }

    if (/同意|批准|验收|上线|accept|approve|release/i.test(message)) {
      return {
        status: 200,
        body: {
          ok: true,
          reply: "聊天中的同意不能作为正式签署。请到 T3 Needs you 对应待办处理决定。",
          requiresFormalTodo: true,
          suggestedAction: "OPEN_FORMAL_TODO",
        },
      };
    }
    return {
      status: 200,
      body: {
        ok: true,
        reply: `关于「${proposal.goal}」的说明：请核对 sources/条款追溯（本回复仅供参考，不构成决定）`,
        requiresFormalTodo: false,
      },
    };
  }

  const decisionMatch = /^\/decisions\/([^/:]+):resolve$/.exec(req.path);
  const decisionId = decisionMatch?.[1];
  if (decisionId !== undefined) {
    const decision = state.decisions[decisionId];
    if (!decision) return notFound();
    if (decision.status === "RESOLVED") {
      return failure(409, "ALREADY_RESOLVED");
    }

    const body = asRecord(req.body) ?? {};
    if (body.expectedVersion !== decision.version) {
      return failure(409, "VERSION_CONFLICT");
    }
    const actorRole = body.actorRole;
    const decisionRole = body.decisionRole;
    if (
      !isNonEmptyString(actorRole) ||
      !isNonEmptyString(decisionRole) ||
      actorRole !== decisionRole
    ) {
      return failure(403, "ROLE_MISMATCH");
    }

    const expiresAt = body.expiresAt !== undefined ? body.expiresAt : decision.expiresAt;
    if (expiresAt !== undefined) {
      const expiresAtMs = typeof expiresAt === "string" ? Date.parse(expiresAt) : Number.NaN;
      if (Number.isNaN(expiresAtMs) || expiresAtMs <= Date.parse(nowUtc())) {
        return failure(409, "DECISION_EXPIRED");
      }
    }

    const option = body.option;
    if (!isNonEmptyString(option)) {
      return failure(400, "BAD_REQUEST");
    }

    decision.status = "RESOLVED";
    decision.option = option;
    decision.resolvedBy = actorRole;
    decision.version += 1;
    return {
      status: 200,
      body: {
        ok: true,
        result: { decisionId, option: decision.option, resolvedBy: decision.resolvedBy },
      },
    };
  }

  const taskMatch = /^\/tasks\/([^/:]+):(pause|cancel)$/.exec(req.path);
  const taskId = taskMatch?.[1];
  const command = taskMatch?.[2];
  if (taskId !== undefined && (command === "pause" || command === "cancel")) {
    const task = state.tasks[taskId];
    if (!task) return notFound();

    const body = asRecord(req.body) ?? {};
    if (!isNonEmptyString(body.commandId)) {
      return failure(400, "BAD_REQUEST");
    }
    if (body.expectedVersion !== task.expectedVersion) {
      return failure(409, "VERSION_CONFLICT");
    }

    if (command === "cancel") {
      task.status = "CANCEL_REQUESTED";
      task.expectedVersion += 1;
      return {
        status: 202,
        body: { ok: true, state: task.status, confirmed: false },
      };
    }

    if (task.supportsNativePause === true) {
      task.status = "PAUSED";
      task.expectedVersion += 1;
      return {
        status: 200,
        body: { ok: true, state: "PAUSED", confirmed: true },
      };
    }

    task.status = "PAUSE_PENDING_CHECKPOINT";
    task.expectedVersion += 1;
    return {
      status: 202,
      body: { ok: true, state: task.status, confirmed: false },
    };
  }

  return notFound();
}

export function createConsoleApi(options: ConsoleApiOptions): {
  handle(req: ConsoleRequest): ConsoleResponse;
} {
  const idempotencyCache = new Map<string, IdempotencyEntry>();
  const nowUtc = options.nowUtc ?? (() => new Date().toISOString());

  return {
    handle(req: ConsoleRequest): ConsoleResponse {
      const headers = normalizeHeaders(req.headers);
      if (headers["x-asef-session"] !== options.sessionToken) {
        return failure(401, "UNAUTHORIZED");
      }

      if (req.method === "POST") {
        if (headers["x-asef-csrf"] !== options.csrfToken) {
          return failure(403, "CSRF_REJECTED");
        }
        const origin = headers.origin;
        if (
          origin !== undefined &&
          origin.length > 0 &&
          !(options.allowedOrigins ?? []).includes(origin)
        ) {
          return failure(403, "ORIGIN_REJECTED");
        }
      }

      const idempotencyKey = headers["idempotency-key"];
      let requestHash = "";
      if (req.method === "POST" && isNonEmptyString(idempotencyKey)) {
        requestHash = createHash("sha256")
          .update(canonicalJson({ method: req.method, path: req.path, body: req.body ?? null }), "utf8")
          .digest("hex");
        const cached = idempotencyCache.get(idempotencyKey);
        if (cached) {
          return cached.requestHash === requestHash
            ? cached.response
            : failure(409, "IDEMPOTENCY_CONFLICT");
        }
      }

      const response =
        req.method === "GET"
          ? handleGet(req, options.state)
          : req.method === "POST"
            ? handlePost(req, options.state, nowUtc, idempotencyKey)
            : notFound();

      if (req.method === "POST" && isNonEmptyString(idempotencyKey)) {
        idempotencyCache.set(idempotencyKey, { requestHash, response });
      }
      return response;
    },
  };
}

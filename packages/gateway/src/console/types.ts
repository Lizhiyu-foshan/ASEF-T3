export interface ConsoleState {
  capabilities: Record<string, unknown>;
  sources: Array<Record<string, unknown>>;
  proposals: Record<
    string,
    {
      id: string;
      revision: number;
      status: string;
      goal: string;
      trace?: unknown[];
      [k: string]: unknown;
    }
  >;
  tasks: Record<
    string,
    {
      id: string;
      expectedVersion: number;
      status: string;
      supportsNativePause?: boolean;
      [k: string]: unknown;
    }
  >;
  decisions: Record<
    string,
    {
      id: string;
      status: "PENDING" | "RESOLVED";
      version: number;
      option?: string;
      resolvedBy?: string;
      [k: string]: unknown;
    }
  >;
}

export interface ConsoleApiOptions {
  sessionToken: string;
  csrfToken: string;
  allowedOrigins?: string[];
  nowUtc?: () => string;
  state: ConsoleState;
}

export interface ConsoleRequest {
  method: "GET" | "POST";
  path: string;
  headers?: Record<string, string>;
  body?: unknown;
}

export interface ConsoleResponse {
  status: number;
  body: Record<string, any>;
}

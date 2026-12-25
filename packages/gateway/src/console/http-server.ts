import { createServer } from "node:http";
import type { createConsoleApi } from "./api";
import type { ConsoleRequest, ConsoleResponse } from "./types";

export function startConsoleHttpServer(
  api: ReturnType<typeof createConsoleApi>,
  port = 0,
): Promise<{
  server: import("node:http").Server;
  port: number;
  host: string;
  close(): Promise<void>;
}> {
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer | string) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    req.on("end", () => {
      const text = Buffer.concat(chunks).toString("utf8");
      let body: unknown;
      if (text.length > 0) {
        try {
          body = JSON.parse(text) as unknown;
        } catch {
          body = text;
        }
      }

      const headers: Record<string, string> = {};
      for (const [key, value] of Object.entries(req.headers)) {
        if (typeof value === "string") {
          headers[key] = value;
        } else if (Array.isArray(value) && value[0] !== undefined) {
          headers[key] = value[0];
        }
      }

      const request: ConsoleRequest = {
        method: (req.method ?? "GET") as ConsoleRequest["method"],
        path: (req.url ?? "/").split("?")[0] ?? "/",
        headers,
        body,
      };
      const response: ConsoleResponse = api.handle(request);
      res.statusCode = response.status;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(response.body));
    });
  });

  return new Promise((resolve, reject) => {
    const onError = (error: Error): void => reject(error);
    server.once("error", onError);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", onError);
      const address = server.address();
      const host =
        typeof address === "object" && address ? address.address : "127.0.0.1";
      const actualPort = typeof address === "object" && address ? address.port : port;
      resolve({
        server,
        port: actualPort,
        host,
        close: () =>
          new Promise<void>((closeResolve) => {
            server.close(() => closeResolve());
          }),
      });
    });
  });
}

// 监控目录解析器（DEV-024 D-B）：项目初始安装/配置时指定 inbox；未指定时默认 <project.workspace>/swarm-inbox。
import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface InboxProjectPaths {
  workspace: string;
  inbox?: string;
}

/** 纯函数解析有效监控目录路径（不创建目录，不读写磁盘）。 */
export function resolveInboxDir(paths: InboxProjectPaths): string {
  if (!paths || typeof paths.workspace !== "string" || paths.workspace.trim().length === 0) {
    throw new Error("project.workspace is required to resolve inbox directory");
  }
  if (typeof paths.inbox === "string" && paths.inbox.trim().length > 0) {
    return resolve(paths.inbox);
  }
  return resolve(paths.workspace, "swarm-inbox");
}

/** 项目初始化时调用：解析并创建监控目录（递归创建，幂等），返回实际路径。 */
export function ensureInboxDir(paths: InboxProjectPaths): string {
  const dir = resolveInboxDir(paths);
  mkdirSync(dir, { recursive: true });
  return dir;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = process.argv[2];
  if (!arg) {
    console.error("Usage: npx tsx scripts/lib/resolve-inbox.mts <workspace> [inbox]");
    process.exit(2);
  }
  const p: InboxProjectPaths = { workspace: arg };
  if (process.argv[3]) p.inbox = process.argv[3];
  const dir = ensureInboxDir(p);
  console.log(JSON.stringify({ inboxDir: dir }));
}

// T3 launcher 命令构造纯函数（与 createAsyncT3Runner 规则一致）：.exe 直接执行；.mjs/.js 由 node 执行。
export function buildT3Command(launcherPath: string, args: string[], nodeExe: string): { cmd: string; args: string[] } {
  const isBinary = /\.exe$/i.test(String(launcherPath ?? ""));
  return isBinary
    ? { cmd: launcherPath, args: [...args] }
    : { cmd: nodeExe, args: [launcherPath, ...args] };
}

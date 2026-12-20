import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

// UTF-8 中文被误按 GBK 解码时常见的可疑字符。
const MOJIBAKE_CHARS = "锛鈥銆涓鍕鐨鏄鏂囦欢鏁嵁娴嬭瘯鐢鎴";
const LEDGER_URL = new URL("../docs/05-Development-Progress.md", import.meta.url);

type MojibakeHit = { line: number; chars: string };

function splitLines(text: string): string[] {
  return text.split(/\r\n|\n|\r/);
}

function isIntentionalSampleLine(line: string): boolean {
  return line.includes("事故") || line.includes("账本乱码");
}

export function scanMojibake(text: string): MojibakeHit[] {
  const hits: MojibakeHit[] = [];

  splitLines(text).forEach((line, index) => {
    if (isIntentionalSampleLine(line)) return;

    const chars = [...new Set([...line].filter((char) => MOJIBAKE_CHARS.includes(char)))].join("");
    if (chars) hits.push({ line: index + 1, chars });
  });

  return hits;
}

function runCli(): void {
  const text = readFileSync(LEDGER_URL, "utf8");
  const hits = scanMojibake(text);
  const lines = splitLines(text);

  for (const hit of hits) {
    const snippet = lines[hit.line - 1]?.trim() ?? "";
    console.error(`docs/05-Development-Progress.md:${hit.line}: [${hit.chars}] ${snippet}`);
  }

  process.exitCode = hits.length === 0 ? 0 : 1;
}

const entryPath = process.argv[1];
if (entryPath && import.meta.url === pathToFileURL(resolve(entryPath)).href) {
  runCli();
}

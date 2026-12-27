// 已签矩阵不可覆盖保护（DEV-033 / R2）：
// 本地试用验收记录绑定了 g01-g09-matrix.json 的 SHA-256；重算时若默认目标恰为该已签文件，
// 自动改道到 recheck 路径（追加式更正），绝不覆盖签署对象本身。
import { existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";

export interface MatrixOutputPlan {
  targetPath: string;
  redirected: boolean;
  reason: string;
}

export function fileSha256Digest(filePath: string): string {
  return "sha256:" + createHash("sha256").update(readFileSync(filePath)).digest("hex");
}

export function planMatrixOutput(opts: {
  defaultTarget: string;
  recheckTarget: string;
  signedMatrixSha256?: string | null;
}): MatrixOutputPlan {
  if (opts.signedMatrixSha256 && existsSync(opts.defaultTarget)) {
    const currentSha = fileSha256Digest(opts.defaultTarget);
    if (currentSha === opts.signedMatrixSha256) {
      return {
        targetPath: opts.recheckTarget,
        redirected: true,
        reason: `default target matches signed acceptance binding (${currentSha.slice(0, 24)}…); redirecting to append-only recheck path`,
      };
    }
  }
  return { targetPath: opts.defaultTarget, redirected: false, reason: "target is not the signed bound artifact" };
}

export interface SecretFinding {
  /** JSON path of the offending string, e.g. "payload.nested.value" */
  path: string;
  /** Pattern name that matched */
  name: string;
  /** Pattern source (kept for evidence; the raw secret is never echoed) */
  pattern: string;
}

interface SecretPattern {
  name: string;
  re: RegExp;
}

/**
 * Heuristic secret patterns (AC-22). Deliberately conservative: a finding
 * blocks delivery; false positives are resolved by humans, never by relaxing
 * the scanner.
 */
const PATTERNS: SecretPattern[] = [
  { name: "private-key", re: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: "openai-key", re: /\bsk-[A-Za-z0-9]{20,}\b/ },
  { name: "github-token", re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/ },
  { name: "aws-access-key", re: /\bAKIA[0-9A-Z]{16}\b/ },
  {
    name: "credential-assignment",
    re: /(?:api[_-]?key|secret|token|passwd|password)\s*[=:]\s*["']?[A-Za-z0-9/_+.-]{12,}/i,
  },
];

function walk(value: unknown, path: string, findings: SecretFinding[]): void {
  if (typeof value === "string") {
    for (const p of PATTERNS) {
      if (p.re.test(value)) {
        findings.push({ path, name: p.name, pattern: p.re.source });
      }
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, i) => walk(item, `${path}[${i}]`, findings));
    return;
  }
  if (value !== null && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      walk(v, path ? `${path}.${k}` : k, findings);
    }
  }
}

export function scanForSecrets(obj: unknown): { findings: SecretFinding[] } {
  const findings: SecretFinding[] = [];
  walk(obj, "", findings);
  return { findings };
}

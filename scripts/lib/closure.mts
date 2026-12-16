export interface ClosureInput {
  start: string;
  end: string;
  clean: boolean;
  auditPass: boolean;
  crossStatus: number | null;
  verdict: string;
  testDouble: boolean;
}

export function checkClosure(input: ClosureInput): boolean {
  return !input.testDouble && input.clean && /^[a-f0-9]{40}$/.test(input.start) &&
    input.start === input.end && input.auditPass && input.crossStatus === 0 &&
    input.verdict === "CONSISTENT";
}

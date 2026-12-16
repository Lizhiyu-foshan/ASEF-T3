import { expect, it } from "vitest";
import { computeVerdict } from "../lib/verdict.mts";
import { checkClosure } from "../lib/closure.mts";
import { cleanAuditInputs } from "../lib/ledger.mts";

it("only new audit reports are exempt from the commit-before-audit rule", () => {
  expect(cleanAuditInputs("?? reports/audit/M2-20261216T123238.md")).toBe(true);
  for (const p of [" M reports/audit/M2-old.md", " D reports/audit/M2-old.md", "?? reports/audit/tool.ts", " M docs/05.md"]) {
    expect(cleanAuditInputs(p)).toBe(false);
  }
});

it("an earlier pass cannot replace a final undetermined verdict", () => {
  const resultContent="Previous result CONSISTENT\nAUDIT RESULT: 7/7 PASS\nLedger-reality consistency: UNDETERMINED";
  expect(computeVerdict({ranOk:true,resultContent}).verdict).toBe("UNDETERMINED");
});

it("closure requires original HEAD, clean inputs and genuine cross-audit evidence",()=>{
  const valid={start:"a".repeat(40),end:"a".repeat(40),clean:true,auditPass:true,crossStatus:0,verdict:"CONSISTENT",testDouble:false};
  expect(checkClosure(valid)).toBe(true);
  for(const change of [{end:"b".repeat(40)},{clean:false},{testDouble:true},{auditPass:false},{crossStatus:1},{verdict:"PARTIAL"}]){
    expect(checkClosure({...valid,...change})).toBe(false);
  }
});

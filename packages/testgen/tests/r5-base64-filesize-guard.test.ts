// R5 编译期不变量校验：当 body 含 contentBase64 且 expect.jsonSubset 断言数值 fileSize 时，二者必须与真实 Base64 解码字节数一致。
import { describe, it, expect } from "vitest";
import { validateAndCompilePlan } from "../src/structured-compiler";

describe("R5 contentBase64 与 fileSize 算术一致性编译期自检", () => {
  it("Base64 'YWM0'（解码 3 字节）配 fileSize=6 判 NOT_RUN 报 BASE64_FILESIZE_MISMATCH，改为 3 则编译通过", () => {
    const mk = (size: number) => validateAndCompilePlan({
      acs: [{ id: "AC-B64" }],
      cases: [{
        caseId: "b64-1", acId: "AC-B64", kind: "NORMAL",
        steps: [{
          kind: "http", method: "POST", path: "/api/archives/a1/attachments",
          body: { fileName: "notes.md", contentBase64: "YWM0" },
          expect: { status: 201, jsonSubset: { attachment: { contentType: "text/markdown", fileSize: size } } },
        }],
      }],
      capabilities: { supportedStepKinds: ["http"], apiRoutes: ["POST /api/archives/:id/attachments"] },
    });

    const bad = mk(6);
    expect(bad.overallStatus).toBe("HAS_NOT_RUN");
    expect(bad.cases[0]!.status).toBe("NOT_RUN");
    expect(bad.cases[0]!.issues.some((i) => i.includes("BASE64_FILESIZE_MISMATCH"))).toBe(true);

    const good = mk(3);
    expect(good.overallStatus).toBe("ALL_COMPILED");
    expect(good.cases[0]!.status).toBe("COMPILED");
  });
});

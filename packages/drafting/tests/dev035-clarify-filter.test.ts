// TDD / DEV-035：澄清只把有业务风险或影响开发方向的取舍交给决策者；纯技术实现细节由程序拦截并默认交设计决定。
import { describe, it, expect } from "vitest";
import { classifyClarifyQuestionForUser } from "../src/clarify-policy";
import { filterClarifyQuestionsForUser } from "../../../scripts/lib/r4-workflow-ops.mts";

describe("DEV-035 澄清问题分级过滤：只问风险与方向，不问技术细节", () => {
  it("纯技术字段/状态码/JSON 包装/函数选型问题判为 SKIP_TECHNICAL_DETAIL", () => {
    const techQs = [
      { id: "q1", question: "图书首次登记返回 200 还是 201 状态码？", options: ["200", "201"] },
      { id: "q2", question: "借出接口返回字段名叫 id 还是 loanId？", options: ["id", "loanId"] },
      { id: "q3", question: "GET /api/loans 返回裸 JSON 数组还是含包装字段的对象？", options: ["数组", "对象"] },
      { id: "q4", question: "写盘用 fs.writeFileSync 同步函数还是 fs.writeFile 异步函数？", options: ["同步函数", "异步函数"] },
    ];
    for (const q of techQs) {
      expect(classifyClarifyQuestionForUser(q).askUser, q.question).toBe(false);
    }
  });

  it("业务规则、权限、风险与数据丢失取舍判为 ASK_USER（含落盘时机背后的数据丢失风险）", () => {
    const bizQs = [
      { id: "b1", question: "查询从未登记的图书时业务上应视为无历史还是非法请求？", options: ["空列表", "报错"] },
      { id: "b2", question: "谁有权限执行删除归档？任何人还是仅管理员？", options: ["任何人", "仅管理员"] },
      { id: "b3", question: "进程被 kill 时是否允许丢失最近一笔尚未落盘的业务记录？", options: ["允许丢最近一笔", "绝不允许丢"] },
      { id: "b4", question: "合并后的档案与拆分后的原档案归属冲突时以哪个为准？", options: ["合并目标", "原档案"] },
    ];
    for (const q of bizQs) {
      expect(classifyClarifyQuestionForUser(q).askUser, q.question).toBe(true);
    }
  });

  it("filterClarifyQuestionsForUser 把混合问题拆成 toAsk（留给用户）与 autoDecided（不问用户并附默认理由）", () => {
    const r = filterClarifyQuestionsForUser([
      { id: "1", question: "字段名用 id 还是 loanId？", options: ["id", "loanId"] },
      { id: "2", question: "同一档案允许几个人合并操作？", options: ["1人", "多人"] },
    ]);
    expect(r.toAsk.length).toBe(1);
    expect(r.toAsk[0].id).toBe("2");
    expect(r.autoDecided.length).toBe(1);
    expect(r.autoDecided[0].policyCode).toBe("TECHNICAL_DETAIL_AUTO_DECIDED");
  });
});

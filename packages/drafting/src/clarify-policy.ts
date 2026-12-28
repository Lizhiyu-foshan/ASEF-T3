// DEV-035 澄清策略（正式决策，适用于真实场景与演练）：
// 决策者只参与「有风险或影响开发方向」的判断（业务目标、范围、权限、核心规则取舍、数据丢失/安全等风险）；
// 纯技术实现细节（字段命名、HTTP 状态码数值、JSON 包装格式、具体库/函数 API 选型）一律由设计角色按惯例默认决定，不弹给用户。
export interface ClarifyPolicyResult {
  askUser: boolean;
  code: string;
  reason: string;
  defaultHint: string;
}

export function classifyClarifyQuestionForUser(q: { question?: unknown; options?: unknown }): ClarifyPolicyResult {
  const text = String(q?.question ?? "").trim();
  const techPatterns: Array<[RegExp, string]> = [
    [/HTTP\s*状态码|状态码.*(?:200|201|400|404)|返回\s*(?:200|201)\s*(?:还是|或|与)/i, "HTTP 状态码数值选型"],
    [/字段名|字段叫|字段取什么名|命名.{0,6}(?:用|叫|选)|键名|属性名/, "JSON 字段命名"],
    [/裸\s*(?:JSON\s*)?数组|包一层|包装字段|wrapper|嵌套对象.{0,8}(?:还是|或).{0,8}平铺|平铺.{0,8}(?:还是|或).{0,8}嵌套|扁平对象.{0,8}还是.{0,8}嵌套/i, "JSON 包装结构"],
    [/fs\.(?:writeFileSync|writeFile|writeSync)|writeFileSync.{0,10}还是.{0,10}writeFile|写盘用.{0,12}函数/i, "具体 Node 文件 API 函数选型"],
  ];
  // 若题干在讨论业务风险/权限/数据丢失取舍（即使顺带提到技术名词），必须留给用户拍板，绝不静默过滤
  const riskOrBizSignals = /权限|风险|丢(?:失|数据)|业务|归属|优先级|范围|冲突|谁能|是否允许丢|保留期|谁有权/;
  for (const [re, label] of techPatterns) {
    if (re.test(text) && !riskOrBizSignals.test(text)) {
      return {
        askUser: false,
        code: "TECHNICAL_DETAIL_AUTO_DECIDED",
        reason: `纯技术实现细节（${label}），按 DEV-035 由设计角色按合理默认决定，不询问决策者`,
        defaultHint: "由设计角色按业界通用约定与可测性自行决定，并在规格 apiContract 中写清精确契约",
      };
    }
  }
  return { askUser: true, code: "BUSINESS_OR_RISK_DECISION", reason: "涉及业务规则/风险/范围/权限取舍，应交决策者判断", defaultHint: "" };
}

export function filterClarifyQuestionsForUser(questionsRaw: unknown): {
  toAsk: Array<{ id: string; question: string; options: string[] }>;
  autoDecided: Array<{ id: string; question: string; options: string[]; policyCode: string; defaultHint: string; reason: string }>;
} {
  const arr = Array.isArray(questionsRaw) ? questionsRaw : [];
  const toAsk: Array<{ id: string; question: string; options: string[] }> = [];
  const autoDecided: Array<{ id: string; question: string; options: string[]; policyCode: string; defaultHint: string; reason: string }> = [];
  for (const item of arr) {
    const q = (item ?? {}) as Record<string, unknown>;
    const id = String(q.id ?? "");
    const question = String(q.question ?? "");
    const options = Array.isArray(q.options) ? q.options.map(String).filter((s) => s.trim()) : [];
    const c = classifyClarifyQuestionForUser({ question, options });
    if (c.askUser) toAsk.push({ id, question, options });
    else autoDecided.push({ id, question, options, policyCode: c.code, defaultHint: c.defaultHint, reason: c.reason });
  }
  return { toAsk, autoDecided };
}

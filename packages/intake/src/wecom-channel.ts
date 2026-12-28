// 企业微信群机器人回调连接器（DEV-033 / R6）：官方回调协议验签（SHA1）＋ AES-256-CBC 加解密 ＋ receiveid(corpId) 校验 ＋ @机器人 文本需求 ＋ 撤回事件 DELETE ＋ 授权撤回停用。
// 说明：群机器人 webhook 只能发不能收；接收群成员 @机器人 消息须企业微信自建应用「接收消息服务器配置」（corpId + token + EncodingAESKey + 公网可达回调 URL）。
// 未获用户 H2 真实企业微信凭据与网络可达授权前，本模块以离线密码学与协议契约测试验证，真实群验证标 BLOCKED/NOT_RUN，绝不伪造线上回执。
import { createHash, createDecipheriv, createCipheriv, timingSafeEqual } from "node:crypto";
import { buildListenerEnvelope } from "./listeners/envelope";
import type { CursorStore } from "./listeners/store";

export interface WeComCryptoConfig {
  token: string;
  encodingAESKey: string; // 43 位 Base64（不含末尾 '='）
  corpId: string;
}

function decodeAesKey(encodingAESKey: string): Buffer {
  const key = Buffer.from(encodingAESKey + "=", "base64");
  if (key.length !== 32) throw new Error("WECOM_AESKEY_INVALID: decoded AES key must be 32 bytes (43-char EncodingAESKey)");
  return key;
}

export function computeWeComSignature(token: string, timestamp: string, nonce: string, encryptMsg: string): string {
  return createHash("sha1").update([token, timestamp, nonce, encryptMsg].map(String).sort().join(""), "utf8").digest("hex");
}

export function verifyWeComSignature(token: string, timestamp: string, nonce: string, encryptMsg: string, expectedSignature: string): boolean {
  const a = Buffer.from(computeWeComSignature(token, timestamp, nonce, encryptMsg), "utf8");
  const b = Buffer.from(String(expectedSignature ?? "").toLowerCase(), "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

/** 企业微信明文结构：16 字节随机串 + 4 字节大端消息长度 + msg + receiveid；PKCS#7 块大小 32 填充。 */
export function decryptWeComCiphertext(encryptedBase64: string, encodingAESKey: string, expectedCorpId?: string): { message: string; receiveId: string } {
  const key = decodeAesKey(encodingAESKey);
  const decipher = createDecipheriv("aes-256-cbc", key, key.subarray(0, 16));
  decipher.setAutoPadding(false);
  const raw = Buffer.concat([decipher.update(Buffer.from(encryptedBase64, "base64")), decipher.final()]);
  const pad = raw.length > 0 ? raw[raw.length - 1]! : 0;
  if (pad < 1 || pad > 32 || pad > raw.length) throw new Error("WECOM_DECRYPT_PADDING_INVALID");
  for (let i = raw.length - pad; i < raw.length; i++) if (raw[i] !== pad) throw new Error("WECOM_DECRYPT_PADDING_INVALID");
  const plain = raw.subarray(0, raw.length - pad);
  if (plain.length < 20) throw new Error("WECOM_DECRYPT_PLAIN_TOO_SHORT");
  const msgLen = plain.readUInt32BE(16);
  if (20 + msgLen > plain.length) throw new Error("WECOM_DECRYPT_LENGTH_INVALID");
  const message = plain.subarray(20, 20 + msgLen).toString("utf8");
  const receiveId = plain.subarray(20 + msgLen).toString("utf8");
  if (expectedCorpId && receiveId !== expectedCorpId) {
    throw new Error(`WECOM_CORP_ID_MISMATCH: expected ${expectedCorpId}, got ${receiveId}`);
  }
  return { message, receiveId };
}

/** 供测试/平台模拟器按官方规范独立加密构造回调密文（内部复用相同规范但供外部构造测试向量）。 */
export function encryptWeComPlaintext(plainMsg: string, receiveId: string, encodingAESKey: string, random16?: Buffer): string {
  const key = decodeAesKey(encodingAESKey);
  const randomBuf = random16 && random16.length === 16 ? random16 : createHash("sha256").update(`${Date.now()}:${Math.random()}`).digest().subarray(0, 16);
  const msgBuf = Buffer.from(plainMsg, "utf8");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(msgBuf.length, 0);
  const body = Buffer.concat([randomBuf, lenBuf, msgBuf, Buffer.from(receiveId, "utf8")]);
  const pad = 32 - (body.length % 32);
  const padded = Buffer.concat([body, Buffer.alloc(pad, pad)]);
  const cipher = createCipheriv("aes-256-cbc", key, key.subarray(0, 16));
  cipher.setAutoPadding(false);
  return Buffer.concat([cipher.update(padded), cipher.final()]).toString("base64");
}

export function buildEncryptedWeComXml(encryptBase64: string, token: string, timestamp: string, nonce: string): string {
  const sig = computeWeComSignature(token, timestamp, nonce, encryptBase64);
  return `<xml><Encrypt><![CDATA[${encryptBase64}]]></Encrypt><MsgSignature><![CDATA[${sig}]]></MsgSignature><TimeStamp>${timestamp}</TimeStamp><Nonce><![CDATA[${nonce}]]></Nonce></xml>`;
}

function decodeEntities(s: string): string {
  return s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").trim();
}

export function extractXmlTag(xml: string, tag: string): string | undefined {
  const m = new RegExp(`<${tag}>([\\s\\S]*?)<\\/${tag}>`, "i").exec(xml);
  if (!m) return undefined;
  let inner = m[1] ?? "";
  const cdata = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(inner);
  if (cdata) return cdata[1];
  return decodeEntities(inner);
}

export interface WeComListenerOptions {
  projectId: string;
  crypto: WeComCryptoConfig;
  botName: string; // 群内机器人显示名（不带 @），例如 "ASEF助手"
  groupId?: string;
  sourceInstanceId?: string;
  requireMention?: boolean; // 默认 true：群成员 @机器人 才作为需求触发
  store: CursorStore;
  nowUtc?: () => string;
  isRevoked?: () => boolean;
}

export function createWeComListener(options: WeComListenerOptions) {
  const sourceInstance = options.sourceInstanceId ?? `wecom:${options.groupId ?? "group"}`;
  const nowUtc = options.nowUtc ?? (() => new Date().toISOString());
  const requireMention = options.requireMention !== false;

  function verifyUrl(q: { msgSignature: string; timestamp: string; nonce: string; echostr: string }): string {
    if (!verifyWeComSignature(options.crypto.token, q.timestamp, q.nonce, q.echostr, q.msgSignature)) {
      throw new Error("WECOM_SIGNATURE_INVALID");
    }
    return decryptWeComCiphertext(q.echostr, options.crypto.encodingAESKey, options.crypto.corpId).message;
  }

  function handleCallback(input: { msgSignature?: string; timestamp?: string; nonce?: string; body: string; msgSignatureFromOuter?: string }) {
    if (options.isRevoked?.()) {
      return { replyText: "success", envelopes: [], stats: { revoked: true, emittedCount: 0 } };
    }
    const outerEncrypt = extractXmlTag(input.body, "Encrypt");
    if (!outerEncrypt) throw new Error("WECOM_CALLBACK_ENCRYPT_FIELD_MISSING");
    const msgSig = input.msgSignature ?? input.msgSignatureFromOuter ?? extractXmlTag(input.body, "MsgSignature") ?? "";
    const ts = input.timestamp ?? extractXmlTag(input.body, "TimeStamp") ?? "";
    const nonce = input.nonce ?? extractXmlTag(input.body, "Nonce") ?? "";
    if (!verifyWeComSignature(options.crypto.token, ts, nonce, outerEncrypt, msgSig)) {
      throw new Error("WECOM_SIGNATURE_INVALID");
    }
    const decrypted = decryptWeComCiphertext(outerEncrypt, options.crypto.encodingAESKey, options.crypto.corpId);
    const xml = decrypted.message;
    const msgType = String(extractXmlTag(xml, "MsgType") ?? "").toLowerCase();
    const event = String(extractXmlTag(xml, "Event") ?? "").toLowerCase();
    const fromUser = String(extractXmlTag(xml, "FromUserName") ?? "unknown");
    const msgId = String(extractXmlTag(xml, "MsgId") ?? extractXmlTag(xml, "MsgID") ?? `${fromUser}-${extractXmlTag(xml, "CreateTime") ?? Date.now()}`);
    const receivedAt = nowUtc();

    // 撤回事件：企业微信撤回回调常见 Event 含 recall/revoke（或 msg_recall），被撤回 MsgId 在 EventKey 或 RecalledMsgId/RecallMsgId
    const isRecall = event.includes("recall") || event.includes("revoke") || msgType === "revoke" || msgType === "recall";
    if (isRecall) {
      const recalledId = String(extractXmlTag(xml, "RecalledMsgId") ?? extractXmlTag(xml, "RecallMsgId") ?? extractXmlTag(xml, "EventKey") ?? "");
      if (!recalledId) return { replyText: "success", envelopes: [], stats: { emittedCount: 0, recallWithoutTarget: 1 } };
      const recalledStoreKey = `wecom:msg:${sourceInstance}:${recalledId}`;
      const storedTarget = options.store.get(recalledStoreKey) as Record<string, unknown> | undefined;
      const targetObjectId = storedTarget && typeof storedTarget.objectId === "string" ? storedTarget.objectId : `wecom-msg:${recalledId}`;
      const prevRev = storedTarget && typeof storedTarget.revNum === "number" ? storedTarget.revNum : 0;
      const revNum = prevRev + 1;
      if (storedTarget) options.store.set(recalledStoreKey, { ...storedTarget, revNum, recalled: true });
      const env = buildListenerEnvelope({
        projectId: options.projectId, sourceInstance, source: "IM", sourceObjectId: targetObjectId,
        sourceRevision: String(revNum), operation: "DELETE", occurredAt: receivedAt, receivedAt,
        actorRef: `wecom-user:${fromUser}`, text: `[撤回消息 msgId=${recalledId}]`,
        locator: `wecom:${options.groupId ?? "group"}#msg=${targetObjectId}`, links: [`wecom-msg:${targetObjectId}`],
      });
      return { replyText: "success", envelopes: [env], stats: { emittedCount: 1, recalled: 1 } };
    }

    const rawContent = String(extractXmlTag(xml, "Content") ?? "").trim();
    const mentionToken = "@" + options.botName;
    const mentioned = rawContent.includes(mentionToken) || rawContent.startsWith(options.botName);
    if (requireMention && !mentioned) {
      return { replyText: "success", envelopes: [], stats: { skippedNoMention: 1, emittedCount: 0 } };
    }

    // 去掉 @机器人 提及前缀，保留真实需求正文（保留 BK-xxx 等业务键标签供跨源归组）
    const cleaned = rawContent.split(mentionToken).join("").trim();
    if (!cleaned) return { replyText: "success", envelopes: [], stats: { skippedEmptyAfterMention: 1, emittedCount: 0 } };

    const storeKey = `wecom:msg:${sourceInstance}:${msgId}`;
    const previous = options.store.get(storeKey) as Record<string, unknown> | undefined;
    const contentHash = "sha256:" + createHash("sha256").update(cleaned, "utf8").digest("hex");
    if (previous && previous.contentHash === contentHash) {
      return { replyText: "success", envelopes: [], stats: { unchanged: 1, emittedCount: 0 } }; // 回调重推幂等
    }

    const revNum = (previous && typeof previous.revNum === "number" ? previous.revNum : 0) + 1;
    const objectId = previous && typeof previous.objectId === "string" ? previous.objectId : `wecom-msg:${msgId}`;
    options.store.set(storeKey, { objectId, contentHash, revNum, msgId, fromUser, updatedAt: receivedAt });

    const env = buildListenerEnvelope({
      projectId: options.projectId, sourceInstance, source: "IM", sourceObjectId: objectId,
      sourceRevision: String(revNum), operation: "UPSERT", occurredAt: receivedAt, receivedAt,
      actorRef: `wecom-user:${fromUser}`, text: cleaned,
      locator: `wecom:${options.groupId ?? "group"}#msg=${objectId}`,
      links: [`wecom-msg:${objectId}`],
    });
    return { replyText: "success", envelopes: [env], stats: { emittedCount: 1 } };
  }

  return { verifyUrl, handleCallback, sourceInstance };
}

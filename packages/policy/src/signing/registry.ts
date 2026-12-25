// 通道适配器注册表与主控 Harness 自动匹配——不写死 OpenCode/T3，换环境只改配置与注册适配器。
import type {
  AutoSigningConfig, HumanSignChannel, LogicalChannelRole, RoleAuthorizer,
} from "./types";

export interface ChannelFactoryContext {
  config: {
    id: string;
    role: LogicalChannelRole;
    adapter: string;
  };
  controlHarnessProvider: string; // 自动解析出的当前主控 provider（供 control 工厂判断自身对应）
}

export type SignChannelFactory = (ctx: ChannelFactoryContext) => HumanSignChannel;

export interface ResolvedChannels {
  controlHarnessProvider: string;
  botIngress?: HumanSignChannel;
  controlHarness?: HumanSignChannel;
  all: HumanSignChannel[]; // 所有应参与呈现的通道（至少含主控与可用 bot）
}

export class SignChannelRegistry {
  private factories = new Map<string, SignChannelFactory>();
  private providerAliases = new Map<string, string>();

  /** 注册一个适配器（key 为适配器标识；alias 可把 harness provider 名映射到同一适配器） */
  register(adapterKey: string, factory: SignChannelFactory, providerAliases: string[] = []): void {
    this.factories.set(adapterKey, factory);
    for (const a of providerAliases) this.providerAliases.set(a.toLowerCase(), adapterKey);
  }

  has(adapterKey: string): boolean {
    return this.factories.has(adapterKey) || this.providerAliases.has(adapterKey.toLowerCase());
  }

  listRegistered(): string[] {
    return [...new Set([...this.factories.keys(), ...this.providerAliases.keys()])].sort();
  }

  resolveAdapterKey(adapterOrProvider: string): string | null {
    if (this.factories.has(adapterOrProvider)) return adapterOrProvider;
    const aliased = this.providerAliases.get(adapterOrProvider.toLowerCase());
    return aliased && this.factories.has(aliased) ? aliased : null;
  }

  /**
   * 自动匹配解析：
   * - 主控 Harness 通道：若 channels 中有显式 role="control-harness" 配置用它；否则按 controlHarnessProvider 在注册表中自动匹配（别名映射）。
   * - bot 入口：按 botChannelId 或 channels 中 role="bot-ingress" 的第一项解析 adapter（将来把 adapter 换成企业微信即可，引擎不变）。
   */
  resolve(cfg: AutoSigningConfig, harnessRoles?: { coordinator?: { provider?: string } }): ResolvedChannels {
    const provider = cfg.controlHarnessProvider ?? harnessRoles?.coordinator?.provider;
    if (!provider) {
      throw Object.assign(new Error("Cannot auto-match control harness: coordinator provider missing in config"), { code: "CONTROL_PROVIDER_MISSING" });
    }

    const controlCfg = cfg.channels.find((c) => c.role === "control-harness");
    const controlAdapterInput = controlCfg?.adapter ?? provider;
    const controlKey = this.resolveAdapterKey(controlAdapterInput);
    if (!controlKey) {
      throw Object.assign(
        new Error(`Control harness '${controlAdapterInput}' (provider '${provider}') has no registered sign channel adapter. Registered: ${this.listRegistered().join(", ")}`),
        { code: "CONTROL_HARNESS_ADAPTER_UNRESOLVED" },
      );
    }
    const controlFactory = this.factories.get(controlKey)!;
    const controlHarness = controlFactory({ config: { id: controlCfg?.id ?? `control-${controlKey}`, role: "control-harness", adapter: controlKey }, controlHarnessProvider: provider });

    let botIngress: HumanSignChannel | undefined;
    const botCfg = cfg.botChannelId
      ? cfg.channels.find((c) => c.id === cfg.botChannelId)
      : cfg.channels.find((c) => c.role === "bot-ingress");
    if (botCfg) {
      const botKey = this.resolveAdapterKey(botCfg.adapter);
      if (!botKey) {
        throw Object.assign(
          new Error(`Bot ingress adapter '${botCfg.adapter}' is not registered. Registered: ${this.listRegistered().join(", ")}`),
          { code: "BOT_CHANNEL_ADAPTER_UNRESOLVED" },
        );
      }
      botIngress = this.factories.get(botKey)!({ config: { id: botCfg.id, role: "bot-ingress", adapter: botKey }, controlHarnessProvider: provider });
    }

    const all: HumanSignChannel[] = [];
    if (botIngress) all.push(botIngress);
    all.push(controlHarness);
    return { controlHarnessProvider: provider, botIngress, controlHarness, all };
  }
}

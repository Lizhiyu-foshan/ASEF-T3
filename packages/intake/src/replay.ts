import type { IngestStatus } from "./intake";
import type { SignalV2Envelope } from "./adapters";

export type SignalAdapterOutput =
  | readonly SignalV2Envelope[]
  | (() => readonly SignalV2Envelope[])
  | { fetch(limit?: number): readonly SignalV2Envelope[] }
  | { read(): readonly SignalV2Envelope[] };

export interface SixSourceAdapters {
  prd: SignalAdapterOutput;
  minutes: SignalAdapterOutput;
  log: SignalAdapterOutput;
  bug: SignalAdapterOutput;
  issues: SignalAdapterOutput;
  prototype: SignalAdapterOutput;
}

export interface ReplayIntake {
  ingest(envelope: object): { status: IngestStatus };
}

export interface ReplayCounts {
  accepted: number;
  duplicate: number;
  quarantined: number;
}

function envelopesFrom(adapter: SignalAdapterOutput): readonly SignalV2Envelope[] {
  if (Array.isArray(adapter)) return adapter;
  if (typeof adapter === "function") return adapter();
  if ("fetch" in adapter) return adapter.fetch();
  if ("read" in adapter) return adapter.read();
  throw new TypeError("Unsupported signal adapter");
}

/** Replay each source in a stable order and count only the intake receipts. */
export function replaySixSources(adapters: SixSourceAdapters, intake: ReplayIntake): ReplayCounts {
  const counts: ReplayCounts = { accepted: 0, duplicate: 0, quarantined: 0 };
  const sources = [
    adapters.prd,
    adapters.minutes,
    adapters.log,
    adapters.bug,
    adapters.issues,
    adapters.prototype,
  ];

  for (const adapter of sources) {
    for (const envelope of envelopesFrom(adapter)) {
      const receipt = intake.ingest(envelope);
      switch (receipt.status) {
        case "ACCEPTED":
          counts.accepted += 1;
          break;
        case "DUPLICATE":
          counts.duplicate += 1;
          break;
        case "QUARANTINED":
          counts.quarantined += 1;
          break;
      }
    }
  }

  return counts;
}

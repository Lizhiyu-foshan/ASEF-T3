import { openEffectStore } from "../packages/effects/src/effects";
import {
  runExportPipeline,
  type ExportContract,
  type PipelineResult,
  type PipelineSteps,
} from "../packages/effects/src/pipeline";

// T3 supplies these globals when loading a host workflow. The sandbox does not
// depend on the host package, so only the runtime bindings are declared here.
declare const T3: any;
declare const Schema: any;
declare const Effect: any;

const { workflow, step } = T3;

export const workflowName = "asef-export";
export const workflowVersion = "v1";
export const steps = [
  "contract",
  "checks",
  "candidate",
  "export",
  "evidence",
] as const;

export interface AsefExportWorkflowPayload {
  storePath: string;
  contract: ExportContract;
}

let boundSteps: PipelineSteps | undefined;

/** Bind host-local executors at startup; workflow invocation payloads stay JSON. */
export function bindAsefExportSteps(steps: PipelineSteps): void {
  boundSteps = steps;
}

/**
 * Versioned EXPORT_ONLY definition. The five logical stages live in the effect
 * pipeline; one host step keeps this a single-Run flow rather than an engine.
 */
export default workflow(
  workflowName,
  {
    version: 1,
    payload: Schema.Struct({
      storePath: Schema.String,
      contract: Schema.Struct({
        contractId: Schema.String,
        digest: Schema.String,
        target: Schema.Literal("EXPORT_ONLY"),
      }),
    }),
    steps,
  },
  Effect.fn(function* (payload: AsefExportWorkflowPayload) {
    const result = yield* step(
      "asef_export_pipeline",
      { returns: Schema.Unknown },
      Effect.sync((): PipelineResult => {
        if (boundSteps === undefined) {
          return {
            ok: false,
            code: "EXPORT_EXECUTOR_NOT_BOUND",
            opKey: `export.write/${payload.contract.contractId}/${payload.contract.digest}`,
          };
        }
        const store = openEffectStore(payload.storePath);
        try {
          return runExportPipeline({
            store,
            contract: payload.contract,
            steps: boundSteps,
          });
        } finally {
          store.close();
        }
      }),
    );
    return result;
  }),
);

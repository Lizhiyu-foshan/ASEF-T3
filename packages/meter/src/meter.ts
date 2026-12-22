export type ManualCategory =
  | "DIRECT_CONTROL"
  | "REQUIREMENT_PLANNING"
  | "DECISION"
  | "CODE_TEST"
  | "ACCEPTANCE"
  | "RELEASE_RECOVERY"
  | "FRAMEWORK_MAINTENANCE"
  | "OTHER";

export type AttemptOutcome =
  | "ACCEPTED"
  | "DONE"
  | "FAILED"
  | "RETURNED"
  | "ABANDONED";

export interface TaskBaseline {
  taskId: string;
  taskType: string;
  complexity: string;
  risk: string;
  baselineMinutesPerAccepted: number;
  baselineMinutesPerDone: number;
}

export interface TaskVerdict {
  ok: true;
  taskId: string;
  attempts: {
    accepted: number;
    done: number;
    failed: number;
    returned: number;
    abandoned: number;
  };
  totalEngineerMinutes: number;
  modelWaitMinutes: number;
  minutesPerAccepted: number | null;
  minutesPerDone: number | null;
  netSavedPerAccepted: number | null;
  netSavedPerDone: number | null;
  noTouchAcceptedTask: number;
  offGateManualActions: number;
  qualityBreach: boolean;
  g2Value: "ACHIEVED" | "NOT_ACHIEVED" | "UNPROVEN";
  scaleRecommendation: "PROCEED" | "HOLD";
  mvpDualGoalEligible: boolean;
}

export interface PilotVerdict {
  ok: true;
  acceptedTasks: number;
  doneTasks: number;
  totalEngineerMinutes: number;
  modelWaitMinutes: number;
  g2Value: "ACHIEVED" | "NOT_ACHIEVED" | "UNPROVEN";
  scaleRecommendation: "PROCEED" | "HOLD";
  mvpDualGoalEligible: boolean;
}

export interface Meter {
  registerTask(
    b: TaskBaseline,
  ): { ok: true } | { ok: false; code: "DUPLICATE_TASK" | "INVALID_INPUT" | "FROZEN" };

  freeze(at: string): { ok: true; frozenAt: string } | { ok: false; code: "INVALID_INPUT" };

  recordManual(e: {
    taskId: string;
    category: ManualCategory;
    person: string;
    minutes: number;
    at: string;
    evidence: string;
  }):
    | { ok: true; entryId: string }
    | { ok: false; code: "NOT_FROZEN" | "UNKNOWN_TASK" | "INVALID_INPUT" };

  recordModelWait(
    taskId: string,
    minutes: number,
    at: string,
  ):
    | { ok: true; modelWaitMinutes: number }
    | { ok: false; code: "NOT_FROZEN" | "UNKNOWN_TASK" | "INVALID_INPUT" };

  recordAttempt(a: {
    taskId: string;
    outcome: AttemptOutcome;
    noTouch: boolean;
    offGateManualMinutes: number;
    modelWaitMinutes: number;
    at: string;
  }):
    | { ok: true; attemptNo: number }
    | { ok: false; code: "NOT_FROZEN" | "UNKNOWN_TASK" | "INVALID_INPUT" };

  recordQualityBreach(
    taskId: string,
    detail: string,
  ): { ok: true } | { ok: false; code: "UNKNOWN_TASK" | "INVALID_INPUT" };

  compute(taskId: string): TaskVerdict | { ok: false; code: "UNKNOWN_TASK" | "NOT_FROZEN" };

  computePilot(): PilotVerdict | { ok: false; code: "NOT_FROZEN" };
}

interface AttemptRecord {
  outcome: AttemptOutcome;
  noTouch: boolean;
  offGateManualMinutes: number;
  modelWaitMinutes: number;
}

interface TaskState {
  baseline: TaskBaseline;
  totalEngineerMinutes: number;
  modelWaitMinutes: number;
  attempts: AttemptRecord[];
  qualityBreach: boolean;
  qualityBreachDetail: string | null;
}

const MANUAL_CATEGORIES: ReadonlySet<ManualCategory> = new Set([
  "DIRECT_CONTROL",
  "REQUIREMENT_PLANNING",
  "DECISION",
  "CODE_TEST",
  "ACCEPTANCE",
  "RELEASE_RECOVERY",
  "FRAMEWORK_MAINTENANCE",
  "OTHER",
]);

const ATTEMPT_OUTCOMES: ReadonlySet<AttemptOutcome> = new Set([
  "ACCEPTED",
  "DONE",
  "FAILED",
  "RETURNED",
  "ABANDONED",
]);

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value > 0;
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0;
}

export function createMeter(config?: { minSamples?: number }): Meter {
  const minSamples = config?.minSamples ?? 3;
  const tasks = new Map<string, TaskState>();
  let frozenAt: string | null = null;
  let nextEntryNumber = 1;

  return {
    registerTask(b) {
      if (
        !isNonEmptyString(b.taskId) ||
        !isNonEmptyString(b.taskType) ||
        !isNonEmptyString(b.complexity) ||
        !isNonEmptyString(b.risk) ||
        !isPositiveInteger(b.baselineMinutesPerAccepted) ||
        !isPositiveInteger(b.baselineMinutesPerDone)
      ) {
        return { ok: false, code: "INVALID_INPUT" };
      }
      if (frozenAt !== null) {
        return { ok: false, code: "FROZEN" };
      }
      if (tasks.has(b.taskId)) {
        return { ok: false, code: "DUPLICATE_TASK" };
      }

      tasks.set(b.taskId, {
        baseline: { ...b },
        totalEngineerMinutes: 0,
        modelWaitMinutes: 0,
        attempts: [],
        qualityBreach: false,
        qualityBreachDetail: null,
      });
      return { ok: true };
    },

    freeze(at) {
      if (!isNonEmptyString(at)) {
        return { ok: false, code: "INVALID_INPUT" };
      }
      if (frozenAt === null) {
        frozenAt = at;
      }
      return { ok: true, frozenAt };
    },

    recordManual(e) {
      if (frozenAt === null) {
        return { ok: false, code: "NOT_FROZEN" };
      }
      if (
        !isNonEmptyString(e.taskId) ||
        !MANUAL_CATEGORIES.has(e.category) ||
        !isNonEmptyString(e.person) ||
        !isPositiveInteger(e.minutes) ||
        !isNonEmptyString(e.at) ||
        !isNonEmptyString(e.evidence)
      ) {
        return { ok: false, code: "INVALID_INPUT" };
      }

      const task = tasks.get(e.taskId);
      if (!task) {
        return { ok: false, code: "UNKNOWN_TASK" };
      }

      task.totalEngineerMinutes += e.minutes;
      const entryId = `e-${String(nextEntryNumber).padStart(4, "0")}`;
      nextEntryNumber += 1;
      return { ok: true, entryId };
    },

    recordModelWait(taskId, minutes, _at) {
      if (frozenAt === null) {
        return { ok: false, code: "NOT_FROZEN" };
      }
      if (!isPositiveInteger(minutes)) {
        return { ok: false, code: "INVALID_INPUT" };
      }

      const task = tasks.get(taskId);
      if (!task) {
        return { ok: false, code: "UNKNOWN_TASK" };
      }

      task.modelWaitMinutes += minutes;
      return { ok: true, modelWaitMinutes: task.modelWaitMinutes };
    },

    recordAttempt(a) {
      if (!isNonEmptyString(a.taskId)) {
        return { ok: false, code: "INVALID_INPUT" };
      }
      if (frozenAt === null) {
        return { ok: false, code: "NOT_FROZEN" };
      }

      const task = tasks.get(a.taskId);
      if (!task) {
        return { ok: false, code: "UNKNOWN_TASK" };
      }
      if (
        !ATTEMPT_OUTCOMES.has(a.outcome) ||
        typeof a.noTouch !== "boolean" ||
        !isNonNegativeInteger(a.offGateManualMinutes) ||
        !isNonNegativeInteger(a.modelWaitMinutes) ||
        typeof a.at !== "string"
      ) {
        return { ok: false, code: "INVALID_INPUT" };
      }

      task.attempts.push({
        outcome: a.outcome,
        noTouch: a.noTouch,
        offGateManualMinutes: a.offGateManualMinutes,
        modelWaitMinutes: a.modelWaitMinutes,
      });
      task.modelWaitMinutes += a.modelWaitMinutes;
      return { ok: true, attemptNo: task.attempts.length };
    },

    recordQualityBreach(taskId, detail) {
      if (!isNonEmptyString(taskId) || typeof detail !== "string") {
        return { ok: false, code: "INVALID_INPUT" };
      }

      const task = tasks.get(taskId);
      if (!task) {
        return { ok: false, code: "UNKNOWN_TASK" };
      }

      if (!task.qualityBreach) {
        task.qualityBreach = true;
        task.qualityBreachDetail = detail;
      }
      return { ok: true };
    },

    compute(taskId) {
      if (frozenAt === null) {
        return { ok: false, code: "NOT_FROZEN" };
      }

      const task = tasks.get(taskId);
      if (!task) {
        return { ok: false, code: "UNKNOWN_TASK" };
      }

      const attempts = {
        accepted: 0,
        done: 0,
        failed: 0,
        returned: 0,
        abandoned: 0,
      };
      let noTouchAcceptedTask = 0;
      let offGateManualActions = 0;

      for (const attempt of task.attempts) {
        switch (attempt.outcome) {
          case "ACCEPTED":
            attempts.accepted += 1;
            break;
          case "DONE":
            attempts.done += 1;
            break;
          case "FAILED":
            attempts.failed += 1;
            break;
          case "RETURNED":
            attempts.returned += 1;
            break;
          case "ABANDONED":
            attempts.abandoned += 1;
            break;
        }
        if (attempt.outcome === "ACCEPTED" && attempt.noTouch) {
          noTouchAcceptedTask += 1;
        }
        if (attempt.offGateManualMinutes > 0) {
          offGateManualActions += 1;
        }
      }

      const minutesPerAccepted =
        attempts.accepted > 0 ? task.totalEngineerMinutes / attempts.accepted : null;
      const minutesPerDone = attempts.done > 0 ? task.totalEngineerMinutes / attempts.done : null;
      const netSavedPerAccepted =
        minutesPerAccepted === null
          ? null
          : task.baseline.baselineMinutesPerAccepted - minutesPerAccepted;
      const netSavedPerDone =
        minutesPerDone === null ? null : task.baseline.baselineMinutesPerDone - minutesPerDone;

      let g2Value: TaskVerdict["g2Value"];
      let scaleRecommendation: TaskVerdict["scaleRecommendation"];
      let mvpDualGoalEligible: boolean;

      const taskSamples = attempts.accepted > 0 || attempts.done > 0 ? 1 : 0;

      if (taskSamples < minSamples) {
        g2Value = "UNPROVEN";
        scaleRecommendation = "HOLD";
        mvpDualGoalEligible = false;
      } else if (task.qualityBreach) {
        g2Value = "NOT_ACHIEVED";
        scaleRecommendation = "HOLD";
        mvpDualGoalEligible = false;
      } else {
        const validNetSavings = [netSavedPerAccepted, netSavedPerDone].filter(
          (value): value is number => value !== null,
        );
        if (validNetSavings.length > 0 && validNetSavings.every((value) => value > 0)) {
          g2Value = "ACHIEVED";
          scaleRecommendation = "PROCEED";
          mvpDualGoalEligible = true;
        } else {
          g2Value = "NOT_ACHIEVED";
          scaleRecommendation = "HOLD";
          mvpDualGoalEligible = false;
        }
      }

      return {
        ok: true,
        taskId,
        attempts: { ...attempts },
        totalEngineerMinutes: task.totalEngineerMinutes,
        modelWaitMinutes: task.modelWaitMinutes,
        minutesPerAccepted,
        minutesPerDone,
        netSavedPerAccepted,
        netSavedPerDone,
        noTouchAcceptedTask,
        offGateManualActions,
        qualityBreach: task.qualityBreach,
        g2Value,
        scaleRecommendation,
        mvpDualGoalEligible,
      };
    },

    computePilot() {
      if (frozenAt === null) {
        return { ok: false as const, code: "NOT_FROZEN" as const };
      }

      let acceptedTasks = 0;
      let doneTasks = 0;
      let totalEngineerMinutes = 0;
      let modelWaitMinutes = 0;
      let baselineAcceptedMinutes = 0;
      let baselineDoneMinutes = 0;
      let qualityBreach = false;

      for (const task of tasks.values()) {
        totalEngineerMinutes += task.totalEngineerMinutes;
        modelWaitMinutes += task.modelWaitMinutes;
        qualityBreach = qualityBreach || task.qualityBreach;

        if (task.attempts.some((attempt) => attempt.outcome === "ACCEPTED")) {
          acceptedTasks += 1;
          baselineAcceptedMinutes += task.baseline.baselineMinutesPerAccepted;
        }
        if (task.attempts.some((attempt) => attempt.outcome === "DONE")) {
          doneTasks += 1;
          baselineDoneMinutes += task.baseline.baselineMinutesPerDone;
        }
      }

      const netSavedPerAccepted =
        acceptedTasks > 0 ? baselineAcceptedMinutes - totalEngineerMinutes : null;
      const netSavedPerDone = doneTasks > 0 ? baselineDoneMinutes - totalEngineerMinutes : null;

      let g2Value: PilotVerdict["g2Value"];
      let scaleRecommendation: PilotVerdict["scaleRecommendation"];
      let mvpDualGoalEligible: boolean;

      if (acceptedTasks + doneTasks < minSamples) {
        g2Value = "UNPROVEN";
        scaleRecommendation = "HOLD";
        mvpDualGoalEligible = false;
      } else if (qualityBreach) {
        g2Value = "NOT_ACHIEVED";
        scaleRecommendation = "HOLD";
        mvpDualGoalEligible = false;
      } else {
        const validNetSavings = [netSavedPerAccepted, netSavedPerDone].filter(
          (value): value is number => value !== null,
        );
        if (validNetSavings.length > 0 && validNetSavings.every((value) => value > 0)) {
          g2Value = "ACHIEVED";
          scaleRecommendation = "PROCEED";
          mvpDualGoalEligible = true;
        } else {
          g2Value = "NOT_ACHIEVED";
          scaleRecommendation = "HOLD";
          mvpDualGoalEligible = false;
        }
      }

      return {
        ok: true as const,
        acceptedTasks,
        doneTasks,
        totalEngineerMinutes,
        modelWaitMinutes,
        g2Value,
        scaleRecommendation,
        mvpDualGoalEligible,
      };
    },
  };
}

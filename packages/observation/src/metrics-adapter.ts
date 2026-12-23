export interface WindowQuery {
  source: string;
  from: string;
  to: string;
  stepSeconds: number;
}

export interface MetricPoint {
  at: string;
  errorCount: number;
  totalCount: number;
}

export interface MetricWindow {
  windowComplete: boolean;
  rawPoints: MetricPoint[];
  totalCount: number;
  errorCount: number;
}

export function pullWindow(
  query: WindowQuery,
  fetch: (query: WindowQuery) => MetricPoint[],
): MetricWindow {
  const rawPoints = fetch({ ...query }).map((point) => ({ ...point }));
  const expectedSteps =
    (Date.parse(query.to) - Date.parse(query.from)) / 1000 / query.stepSeconds;

  return {
    windowComplete: rawPoints.length >= expectedSteps,
    rawPoints,
    totalCount: rawPoints.reduce((total, point) => total + point.totalCount, 0),
    errorCount: rawPoints.reduce((total, point) => total + point.errorCount, 0),
  };
}

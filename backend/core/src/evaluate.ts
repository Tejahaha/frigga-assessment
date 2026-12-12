/**
 * Compare a derived column with the existing model inputs.
 *
 * Takes: A checked working copy, applied operations and model choices.
 * Returns: Reproducible fold scores, a comparison verdict and warnings, or AppError.
 * Expected: Use passing rows only; refuse leakage and datasets too small for comparison.
 */
import { evaluationPolicy } from "./evaluation.policy.js";
import { NUMBER, toIsoDate } from "./columns.js";
import { AppError, LIMITS, type CheckResult } from "./index.js";
import type { Operation } from "./operations.js";

export type EvaluationChoices = {
  candidate: number;
  target: number;
  task: "regression" | "classification";
  excluded: number[];
  independent: boolean;
};

export type Evaluation = {
  model: "Ridge regression" | "L2 logistic regression";
  metric: "Mean absolute error" | "Balanced accuracy";
  eligibleRows: number;
  excludedRows: {
    rejected: number;
    unusableTarget: number;
  };
  baselineFeatures: number[];
  candidate: number;
  dropped: {
    position: number;
    reason: string;
  }[];
  warnings: string[];
  baseline: number;
  enhanced: number;
  verdict: "improved" | "worse" | "no clear difference";
  folds: {
    rows: number;
    baseline: number;
    enhanced: number;
    improvement: number;
  }[];
};

const settings = evaluationPolicy;
const invalid = (message: string): never => {
  throw new AppError(422, "EVALUATION_UNAVAILABLE", message);
};

/** Read the serialized form choices. Invalid or missing choices become a 400 error. */
export function parseEvaluation(field: unknown): EvaluationChoices {
  let data: unknown;
  try {
    data = typeof field === "string" ? JSON.parse(field) : null;
  } catch {
    data = null;
  }
  const bad = () =>
    new AppError(
      400,
      "EVALUATION_SETTINGS",
      "Choose a derived column, a target, and a prediction task.",
    );
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw bad();
  }
  const input = data as Record<string, unknown>;
  const { candidate, target, task, excluded, independent } = input;
  const position = (value: unknown): value is number =>
    typeof value === "number" && Number.isInteger(value) && value > 0 && value <= LIMITS.columns;
  if (
    Object.keys(input).length !== 5 ||
    !position(candidate) ||
    !position(target) ||
    (task !== "regression" && task !== "classification") ||
    !Array.isArray(excluded) ||
    excluded.length > LIMITS.columns ||
    !excluded.every(position) ||
    typeof independent !== "boolean"
  ) {
    throw bad();
  }
  return { candidate, target, task, excluded, independent };
}

function derivedColumns(width: number, operations: Operation[]) {
  const products = operations.filter((operation) => operation.kind === "multiply");
  const originalWidth = width - products.length;
  const ancestors = new Map<number, Set<number>>();
  products.forEach(({ left, right }, index) => {
    ancestors.set(
      originalWidth + index + 1,
      new Set([left, right, ...(ancestors.get(left) ?? []), ...(ancestors.get(right) ?? [])]),
    );
  });
  return ancestors;
}

const idLike = (label: string) =>
  label
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .some((word) => ["id", "identifier", "sku", "postal", "zip", "code", "account"].includes(word));

function numeric(cell: string): number | null {
  const value = cell.trim();
  if (!NUMBER.test(value)) {
    return null;
  }
  const number = Number(value);
  return Math.abs(number) <= settings.maximumMagnitude ? number : null;
}

function independenceWarnings({ columns, passing }: CheckResult): string[] {
  const warnings: string[] = [];
  for (const column of columns) {
    const cells = passing.map((row) => row.cells[column.position - 1].trim()).filter(Boolean);
    if (idLike(column.originalLabel) && cells.length !== new Set(cells).size) {
      warnings.push(
        `${column.label} repeats. Records from the same entity can appear in training and test folds.`,
      );
    }
    if (column.type === "date" && !column.needsDateOrder) {
      const dates = cells
        .map((cell) => toIsoDate(cell, column.dateOrder))
        .filter((date) => date !== null);
      const chronological = dates.every((date, i) => !i || date >= dates[i - 1]);
      const reverse = dates.every((date, i) => !i || date <= dates[i - 1]);
      if (new Set(dates).size > 1 && (chronological || reverse)) {
        warnings.push(
          `${column.label} is ordered by time. Random folds can mix earlier and later records.`,
        );
      }
    }
  }
  return warnings;
}

/** One seeded shuffle shared by the baseline and candidate comparisons. */
function foldIndices(labels: number[], classification: boolean): number[][] {
  let state = settings.seed as number;
  const random = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2 ** 32;
  };
  const folds: number[][] = Array.from({ length: settings.folds }, () => []);
  const indices = labels.map((_, i) => i);
  const groups = classification
    ? [indices.filter((i) => labels[i] === 0), indices.filter((i) => labels[i] === 1)]
    : [indices];
  let offset = 0;
  for (const group of groups) {
    for (let i = group.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [group[i], group[j]] = [group[j], group[i]];
    }
    group.forEach((row, i) => folds[(i + offset) % folds.length].push(row));
    offset = (offset + group.length) % folds.length;
  }
  return folds;
}

const mean = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;

/**
 * Learn how to fill missing values and scale each column from the training rows only.
 * Return a function that applies those same numbers to both training and test rows.
 */
function standardizer(train: (number | null)[][]) {
  const scales = train[0].map((_, j) => {
    const observed = train.map((row) => row[j]).filter((v) => v !== null);
    const center = observed.length ? mean(observed) : 0;
    const spread = Math.sqrt(
      train.reduce((sum, row) => sum + ((row[j] ?? center) - center) ** 2, 0) / train.length,
    );
    return { center, spread: spread || 1 };
  });
  return (row: (number | null)[]) => [
    1,
    ...scales.map(({ center, spread }, j) => ((row[j] ?? center) - center) / spread),
  ];
}

const dot = (a: number[], b: number[]) => a.reduce((sum, value, i) => sum + value * b[i], 0);

/**
 * Fit a model that predicts a number. Return one weight per input, including the intercept.
 * The penalty limits unstable weights; Cholesky solves the resulting linear system.
 */
function ridge(x: number[][], y: number[]) {
  const width = x[0].length;
  const gram = Array.from({ length: width }, () => Array<number>(width).fill(0));
  const rhs = Array<number>(width).fill(0);
  for (let row = 0; row < x.length; row++) {
    for (let i = 0; i < width; i++) {
      rhs[i] += x[row][i] * y[row];
      for (let j = 0; j <= i; j++) {
        gram[i][j] += x[row][i] * x[row][j];
      }
    }
  }
  for (let i = 1; i < width; i++) {
    gram[i][i] += settings.lambda;
  }
  const lower = Array.from({ length: width }, () => Array<number>(width).fill(0));
  const intermediate = Array<number>(width).fill(0);
  for (let i = 0; i < width; i++) {
    for (let j = 0; j <= i; j++) {
      const remaining = gram[i][j] - dot(lower[i], lower[j]);
      lower[i][j] = i === j ? Math.sqrt(remaining) : remaining / lower[j][j];
    }
    intermediate[i] = (rhs[i] - dot(lower[i], intermediate)) / lower[i][i];
  }
  const weights = Array<number>(width).fill(0);
  for (let i = width - 1; i >= 0; i--) {
    let residual = intermediate[i];
    for (let j = i + 1; j < width; j++) {
      residual -= lower[j][i] * weights[j];
    }
    weights[i] = residual / lower[i][i];
  }
  return weights;
}

/** Fit a two-class model by repeatedly adjusting its weights to reduce prediction error. */
function logistic(x: number[][], y: number[]) {
  const weights = Array<number>(x[0].length).fill(0);
  const probability = mean(y);
  weights[0] = Math.log(probability / (1 - probability));
  const penalty = settings.lambda / x.length;
  const step = 1 / (0.25 * mean(x.map((row) => dot(row, row))) + penalty);
  for (let iteration = 0; iteration < settings.iterations; iteration++) {
    const gradient = Array<number>(weights.length).fill(0);
    x.forEach((row, i) => {
      const error = 1 / (1 + Math.exp(-dot(row, weights))) - y[i];
      for (let j = 0; j < gradient.length; j++) {
        gradient[j] += error * row[j];
      }
    });
    for (let j = 0; j < weights.length; j++) {
      weights[j] -= step * (gradient[j] / x.length + (j === 0 ? 0 : penalty * weights[j]));
    }
  }
  return weights;
}

/** Train on one group of rows, predict a separate group, and return that group's score. */
function scoreFold(
  values: (number | null)[][],
  targets: number[],
  train: number[],
  test: number[],
  features: number[],
  classification: boolean,
) {
  const observed = train.map((index) => targets[index]);
  const x = train.map((row) => features.map((position) => values[row][position - 1]));
  const transform = standardizer(x);
  const meanTarget = mean(observed);
  const weights = features.length
    ? (classification ? logistic : ridge)(x.map(transform), observed)
    : [];
  const predicted = test.map((row) => {
    if (!features.length) {
      return classification ? Number(meanTarget >= 0.5) : meanTarget;
    }
    const prediction = dot(
      transform(features.map((position) => values[row][position - 1])),
      weights,
    );
    return classification ? Number(prediction >= 0) : prediction;
  });
  const expected = test.map((row) => targets[row]);
  if (!classification) {
    return mean(expected.map((value, i) => Math.abs(value - predicted[i])));
  }
  return mean(
    [0, 1].map(
      (label) =>
        expected.filter((value, i) => value === label && predicted[i] === label).length /
        expected.filter((value) => value === label).length,
    ),
  );
}

/**
 * Compare models with and without the derived column using the same held-out rows.
 * Return scores and explanations; refuse unusable targets, leakage and small samples.
 */
export function evaluate(
  result: CheckResult,
  operations: Operation[],
  choices: EvaluationChoices,
): Evaluation {
  const { candidate, target, task, excluded, independent } = choices;
  const classification = task === "classification";
  const derived = derivedColumns(result.headers.length, operations);
  if (!derived.has(candidate) || candidate === target) {
    invalid("Choose a derived column and a different target.");
  }
  if (derived.get(candidate)?.has(target)) {
    invalid("The tested column uses the target. Choose a column available before prediction.");
  }
  if (!result.columns[target - 1] || excluded.some((position) => !result.columns[position - 1])) {
    invalid("A selected column is no longer in the working copy.");
  }
  const rows = result.passing.flatMap((row) => {
    const cell = row.cells[target - 1].trim();
    const label = classification ? cell || null : numeric(cell);
    return label === null ? [] : [{ row, label }];
  });
  if (rows.length < settings.minimumRows) {
    invalid(
      `At least ${settings.minimumRows} passing rows with a usable target are required. Found ${rows.length}.`,
    );
  }
  const classes = [...new Set(rows.map(({ label }) => label))].sort();
  if (classes.length === 1) {
    invalid("The target is constant.");
  }
  if (classification) {
    if (classes.length !== 2) {
      invalid("Binary classification needs exactly two target values.");
    }
    if (
      classes.some(
        (label) => rows.filter((row) => row.label === label).length < settings.minimumClassRows,
      )
    ) {
      invalid(`Each class needs at least ${settings.minimumClassRows} passing rows.`);
    }
  }
  const warnings = independenceWarnings(result);
  if (warnings.length && !independent) {
    throw new AppError(
      422,
      "INDEPENDENCE_CONFIRMATION",
      "Random folds assume independent rows. Confirm that this comparison is appropriate.",
      { warnings },
    );
  }
  const targets = rows.map(({ label }) =>
    classification ? Number(label === classes[1]) : Number(label),
  );
  const values = rows.map(({ row }) => row.cells.map(numeric));
  const uniqueValues = (position: number) =>
    new Set(values.map((row) => row[position - 1]).filter((value) => value !== null)).size;
  if (uniqueValues(candidate) < 2) {
    invalid("The tested column has no numeric variation on the eligible rows.");
  }
  const dropped: Evaluation["dropped"] = [];
  const baselineFeatures = result.columns.flatMap(({ position, type, originalLabel }) => {
    if (position === candidate || position === target) {
      return [];
    }
    // Keep the first matching explanation: the order is part of the result shown to users.
    let reason = "";
    if (derived.get(position)?.has(target)) {
      reason = "Derived from the target";
    } else if (excluded.includes(position)) {
      reason = "Excluded by you";
    } else if (idLike(originalLabel)) {
      reason = "Identifier column";
    } else if (type !== "number" && !derived.has(position)) {
      reason = "Not a numeric column";
    } else if (uniqueValues(position) < 2) {
      reason = "Constant or no usable numeric values";
    }
    if (reason) {
      dropped.push({ position, reason });
      return [];
    }
    return [position];
  });
  if (baselineFeatures.length + 1 > settings.maximumFeatures) {
    invalid(
      `Exclude predictors to use at most ${settings.maximumFeatures} columns including the tested one.`,
    );
  }
  const folds = foldIndices(targets, classification);
  const scores = folds.map((test, i) => {
    const train = folds.flatMap((indices, j) => (i === j ? [] : indices));
    const baseline = scoreFold(values, targets, train, test, baselineFeatures, classification);
    const enhanced = scoreFold(
      values,
      targets,
      train,
      test,
      [...baselineFeatures, candidate],
      classification,
    );
    return {
      rows: test.length,
      baseline,
      enhanced,
      improvement: classification ? enhanced - baseline : baseline - enhanced,
    };
  });
  const gains = scores.some(({ improvement }) => improvement > 1e-9);
  const losses = scores.some(({ improvement }) => improvement < -1e-9);
  return {
    model: classification ? "L2 logistic regression" : "Ridge regression",
    metric: classification ? "Balanced accuracy" : "Mean absolute error",
    eligibleRows: rows.length,
    excludedRows: {
      rejected: result.rejected.length,
      unusableTarget: result.passing.length - rows.length,
    },
    baselineFeatures,
    candidate,
    dropped,
    warnings,
    baseline: mean(scores.map((fold) => fold.baseline)),
    enhanced: mean(scores.map((fold) => fold.enhanced)),
    verdict: gains === losses ? "no clear difference" : gains ? "improved" : "worse",
    folds: scores,
  };
}

/**
 * Build the working copy by applying fixes in order.
 *
 * Takes: Original CSV bytes, column overrides and a list of operations.
 * Returns: A checked working copy, removed record numbers and examples of each change.
 * Expected: Prefer passing duplicates; preserve source bytes and surviving row order.
 */
import { csvPolicy, csvMessages } from "./csv.policy.js";
import { buildColumns, matches, NUMBER, toIsoDate, type ColumnOverride } from "./columns.js";
import { isFormulaRisk } from "./export.js";
import {
  AppError,
  checkDataset,
  LIMITS,
  readDataset,
  type CheckResult,
  type Dataset,
} from "./index.js";

export type Operation =
  | {
      kind: "remove_duplicates";
      position: number | null;
    }
  | {
      kind: "align_dates";
      position: number;
    }
  | {
      kind: "fill_blanks";
      position: number;
      value: string;
    }
  | {
      kind: "multiply";
      left: number;
      right: number;
      name: string;
    };

export type OperationEffect = {
  affectedRows: number;
  /** Changed values only. A removed row shows its first five cells. */
  examples: {
    record: number;
    before: string[];
    after: string[];
  }[];
};

export type PreviewResult = CheckResult & {
  effects: OperationEffect[];
  removed: number[];
};

const positivePosition = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value > 0 && value <= LIMITS.columns;

export function parseOperations(field: unknown): Operation[] {
  if (field === undefined) {
    return [];
  }
  const invalid = (message: string): never => {
    throw new AppError(400, "OPERATIONS", message);
  };
  let list: unknown;
  try {
    list = typeof field === "string" ? JSON.parse(field) : undefined;
  } catch {
    invalid("The fixes could not be read.");
  }
  if (!Array.isArray(list)) {
    return invalid("Send fixes as a JSON list.");
  }
  if (list.length > csvPolicy.maxOperations) {
    return invalid(`Use at most ${csvPolicy.maxOperations} fixes.`);
  }
  return list.map((item: unknown, i): Operation => {
    const { kind, position, left, right, name, value } = (item ?? {}) as Record<string, unknown>;
    const exactFields = (count: number) => Object.keys((item ?? {}) as object).length === count;
    if (
      kind === "remove_duplicates" &&
      (position === null || positivePosition(position)) &&
      exactFields(2)
    ) {
      return { kind, position };
    }
    if (kind === "align_dates" && positivePosition(position) && exactFields(2)) {
      return { kind, position };
    }
    if (
      kind === "fill_blanks" &&
      positivePosition(position) &&
      typeof value === "string" &&
      exactFields(3)
    ) {
      return { kind, position, value };
    }
    if (
      kind === "multiply" &&
      positivePosition(left) &&
      positivePosition(right) &&
      typeof name === "string" &&
      exactFields(4)
    ) {
      return { kind, left, right, name };
    }
    return invalid(`Fix ${i + 1} has invalid settings.`);
  });
}

function decimal(value: string) {
  const [whole, fraction = ""] = value.replace(/^[+-]/, "").split(".");
  const magnitude = BigInt(whole + fraction);
  return { coefficient: value.startsWith("-") ? -magnitude : magnitude, scale: fraction.length };
}

function multiply(left: string, right: string): string {
  const a = decimal(left),
    b = decimal(right);
  const product = a.coefficient * b.coefficient;
  const scale = a.scale + b.scale;
  const sign = product < 0n ? "-" : "";
  const digits = (product < 0n ? -product : product).toString().padStart(scale + 1, "0");
  if (!scale) {
    return sign + digits;
  }
  const fractional = digits.slice(-scale).replace(/0+$/, "");
  return sign + digits.slice(0, -scale) + (fractional ? "." + fractional : "");
}

export function replay(
  input: Uint8Array,
  overrides: ColumnOverride[],
  operations: Operation[],
): PreviewResult {
  const dataset = readDataset(input);
  const effects: OperationEffect[] = [];
  const removed: number[] = [];
  // Bound intermediate data growth as well as the original upload.
  const encoder = new TextEncoder();
  const size = (value: string) => encoder.encode(value).length;
  let bytes = dataset.headers.reduce((count, cell) => count + size(cell), 0);
  for (const row of dataset.rows) {
    for (const cell of row.cells) {
      bytes += size(cell);
    }
  }
  operations.forEach((operation, index) => {
    const effect: OperationEffect = { affectedRows: 0, examples: [] };
    const fail = (message: string): never => {
      throw new AppError(422, "OPERATION_INVALID", `Fix ${index + 1}: ${message}`);
    };
    const addBytes = (delta: number) => {
      bytes += delta;
      if (bytes > LIMITS.bytes) {
        fail("The working copy would exceed the CSV size limit.");
      }
    };
    const note = (record: number, before: string[], after: string[]) => {
      effect.affectedRows++;
      if (effect.examples.length < 5) {
        effect.examples.push({ record, before, after });
      }
    };
    const eligible = dataset.rows.filter((row) => row.originalWidth === undefined);
    const columnAt = (position: number) => {
      if (position > dataset.headers.length) {
        return fail("That column no longer exists.");
      }
      return buildColumns(
        dataset.headers,
        eligible.map((row) => row.cells),
        overrides.filter((override) => override.position <= dataset.headers.length),
      )[position - 1];
    };
    const validateCell = (value: string) => {
      if (Array.from(value).length > LIMITS.field) {
        fail(csvMessages.fieldTooLong(LIMITS.field));
      }
      if (isFormulaRisk(value)) {
        fail("This value could run as a spreadsheet formula.");
      }
    };
    const replace = (row: Dataset["rows"][number], position: number, value: string) => {
      const previous = row.cells[position - 1];
      if (value === previous) {
        return;
      }
      addBytes(size(value) - size(previous));
      row.cells[position - 1] = value;
      note(row.record, [previous], [value]);
    };
    switch (operation.kind) {
      case "remove_duplicates": {
        const position = operation.position;
        const column = position === null ? undefined : columnAt(position);
        if (column && !column.unique) {
          fail("Mark that column unique before removing duplicates by its value.");
        }
        const keyFor = (cells: string[]) => {
          const value = position === null ? JSON.stringify(cells) : cells[position - 1].trim();
          return column?.type === "email" ? value.toLowerCase() : value;
        };
        // Prefer the checker’s passing record, even when a rejected row came first.
        // If none passes, keep the first occurrence so the user can still repair it.
        const retained = new Map<string, number>();
        for (const row of checkDataset(dataset, overrides).passing) {
          retained.set(keyFor(row.cells), row.record);
        }
        dataset.rows = dataset.rows.filter((row) => {
          if (row.originalWidth !== undefined) {
            return true;
          }
          const key = keyFor(row.cells);
          if (!key) {
            return true;
          }
          if (!retained.has(key)) {
            retained.set(key, row.record);
            return true;
          }
          if (retained.get(key) === row.record) {
            return true;
          }
          for (const cell of row.cells) {
            addBytes(-size(cell));
          }
          removed.push(row.record);
          note(row.record, row.cells.slice(0, 5), []);
          return false;
        });
        break;
      }
      case "align_dates": {
        const column = columnAt(operation.position);
        if (column.type !== "date") {
          fail("Choose a date column.");
        }
        if (column.needsDateOrder) {
          fail("Choose a date order in Columns and recheck first.");
        }
        for (const row of eligible) {
          const normalized = toIsoDate(row.cells[operation.position - 1], column.dateOrder);
          if (normalized !== null) {
            replace(row, operation.position, normalized);
          }
        }
        break;
      }
      case "fill_blanks": {
        const value = operation.value;
        const column = columnAt(operation.position);
        validateCell(value);
        if (!value.trim() || !matches(column.type, value.trim(), column.dateOrder)) {
          fail(`Enter a nonblank value valid for ${column.label} (${column.type}).`);
        }
        for (const row of eligible) {
          if (!row.cells[operation.position - 1].trim()) {
            replace(row, operation.position, value);
          }
        }
        break;
      }
      case "multiply": {
        if (operation.left > dataset.headers.length || operation.right > dataset.headers.length) {
          fail("An input column no longer exists.");
        }
        if (dataset.headers.length >= LIMITS.columns) {
          fail(csvMessages.tooManyColumns(LIMITS.columns));
        }
        const name = operation.name.trim();
        validateCell(operation.name);
        if (
          !name ||
          dataset.headers.some((header) => header.trim().toLowerCase() === name.toLowerCase())
        ) {
          fail("Enter a new, unique column name.");
        }
        addBytes(size(name));
        dataset.headers.push(name);
        for (const row of eligible) {
          const positions = [...new Set([operation.left, operation.right])];
          const invalid = positions.filter((position) => {
            const value = row.cells[position - 1].trim();
            return value && !NUMBER.test(value);
          });
          for (const position of invalid) {
            (row.operationIssues ??= []).push({
              position,
              code: "INVALID_OPERAND",
              message: `${name} could not be calculated. Enter a decimal number in this column.`,
            });
          }
          const left = row.cells[operation.left - 1].trim();
          const right = row.cells[operation.right - 1].trim();
          const value = invalid.length || !left || !right ? "" : multiply(left, right);
          validateCell(value);
          addBytes(size(value));
          row.cells.push(value);
          note(row.record, [left, right], [value]);
        }
        break;
      }
    }
    effects.push(effect);
  });
  return { ...checkDataset(dataset, overrides), effects, removed };
}

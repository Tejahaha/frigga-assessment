/**
 * Work out column types and apply the user’s column rules.
 *
 * Takes: Headers, cell values and optional overrides.
 * Returns: Column descriptions, validated overrides and date/type matching results.
 * Expected: Compare trimmed values without rewriting the original cells.
 */
import { csvPolicy } from "./csv.policy.js";
// Column typing and per-cell rules. Pure functions. Cells are compared trimmed and never rewritten.
import { AppError } from "./errors.js";

export const TYPES = ["text", "number", "date", "email"] as const;

export type ColumnType = (typeof TYPES)[number];

export type DateOrder = "DMY" | "MDY";

/** What the user changed for one column. Columns are addressed by 1-based position. */
export type ColumnOverride = {
  position: number;
  type?: ColumnType;
  required?: boolean;
  unique?: boolean;
  dateOrder?: DateOrder;
};

export type Column = {
  position: number;
  originalLabel: string;
  label: string;
  type: ColumnType;
  inferredType: ColumnType;
  /** Non-blank cells that match `type`, out of `nonBlank`. */
  evidence: number;
  nonBlank: number;
  blank: number;
  required: boolean;
  unique: boolean;
  dateOrder?: DateOrder;
  /** Some dates could be day-first or month-first and the user has not chosen. */
  needsDateOrder: boolean;
};

export const EMAIL = new RegExp(csvPolicy.emailPattern, "u");
export const NUMBER = /^[+-]?(\d+(\.\d+)?|\.\d+)$/;
const LEADING_ZERO = /^[+-]?0\d/;
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const SLASHED_DATE = /^(\d{1,2})([/.-])(\d{1,2})\2(\d{4})$/;
const realDate = (year: number, month: number, day: number) =>
  month >= 1 && month <= 12 && day >= 1 && day <= new Date(Date.UTC(year, month, 0)).getUTCDate();

/** Which day/month readings of `value` are real dates. ISO dates read the same both ways. */
function dateReadings(value: string): {
  DMY: boolean;
  MDY: boolean;
  ambiguous: boolean;
} {
  const iso = ISO_DATE.exec(value);
  if (iso) {
    const valid = realDate(+iso[1], +iso[2], +iso[3]);
    return { DMY: valid, MDY: valid, ambiguous: false };
  }
  const slashed = SLASHED_DATE.exec(value);
  if (!slashed) {
    return { DMY: false, MDY: false, ambiguous: false };
  }
  const [first, second, year] = [+slashed[1], +slashed[3], +slashed[4]];
  const DMY = realDate(year, second, first);
  const MDY = realDate(year, first, second);
  return { DMY, MDY, ambiguous: DMY && MDY && first !== second };
}

export function matches(type: ColumnType, value: string, order?: DateOrder): boolean {
  if (type === "number") {
    return NUMBER.test(value);
  }
  if (type === "email") {
    return EMAIL.test(value);
  }
  if (type === "date") {
    const readings = dateReadings(value);
    return order ? readings[order] : readings.DMY || readings.MDY;
  }
  return true;
}

export const isDate = (value: string) => matches("date", value);

/** Normalize an unambiguous date using the same calendar checks as validation. */
export function toIsoDate(cell: string, order?: DateOrder): string | null {
  const value = cell.trim();
  if (!matches("date", value, order)) {
    return null;
  }
  const parts = SLASHED_DATE.exec(value);
  if (!parts) {
    return value;
  }
  if (!order && dateReadings(value).ambiguous) {
    return null;
  }
  const [day, month] = order === "MDY" ? [parts[3], parts[1]] : [parts[1], parts[3]];
  return `${parts[4]}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
}

function inferType(label: string, values: string[]): ColumnType {
  const words = label
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z0-9]+/);
  const { textHeaderWords, typedHeaderWords, inference } = csvPolicy;
  if (values.length < inference.minValues) {
    const known = words.find((word) => Object.hasOwn(typedHeaderWords, word)) as
      keyof typeof typedHeaderWords | undefined;
    return known ? typedHeaderWords[known] : "text";
  }
  // IDs, postal codes and SKUs look numeric but are labels. That rules out "number" only:
  // an "Email ID" or "Account Opened Date" column is still checked.
  const isLabel =
    words.some((word) => (textHeaderWords as readonly string[]).includes(word)) ||
    values.some((value) => NUMBER.test(value) && LEADING_ZERO.test(value));
  const candidates: readonly ColumnType[] = isLabel
    ? ["email", "date"]
    : ["number", "email", "date"];
  const agrees = (type: ColumnType) =>
    values.filter((value) => matches(type, value)).length >= values.length * inference.agreement;
  return candidates.find(agrees) ?? "text";
}

/** `rows` must all have as many cells as `headers`. */
export function buildColumns(
  headers: string[],
  rows: string[][],
  overrides: ColumnOverride[],
): Column[] {
  const changes = new Map(overrides.map((o) => [o.position, o]));
  if ([...changes.keys()].some((position) => position > headers.length)) {
    throw new AppError(400, "OVERRIDES", "A column setting points past the last column.");
  }
  const names = headers.map((header, i) => header.trim() || `Column ${i + 1}`);
  return headers.map((originalLabel, i) => {
    const position = i + 1;
    const change = changes.get(position);
    const values = rows.map((row) => row[i].trim()).filter(Boolean);
    const inferredType = inferType(originalLabel, values);
    const type = change?.type ?? inferredType;
    let dateOrder: DateOrder | undefined;
    let needsDateOrder = false;
    if (type === "date") {
      dateOrder = change?.dateOrder;
      if (!dateOrder) {
        const readings = values.map(dateReadings);
        const dayFirst = readings.some((r) => r.DMY && !r.MDY);
        const monthFirst = readings.some((r) => r.MDY && !r.DMY);
        needsDateOrder = readings.some((r) => r.ambiguous) || (dayFirst && monthFirst);
        if (!needsDateOrder) {
          dateOrder = dayFirst ? "DMY" : monthFirst ? "MDY" : undefined;
        }
      }
    }
    return {
      position,
      originalLabel,
      label:
        names.indexOf(names[i]) === names.lastIndexOf(names[i])
          ? names[i]
          : `${names[i]} (column ${position})`,
      type,
      inferredType,
      evidence: values.filter((value) => matches(type, value, dateOrder)).length,
      nonBlank: values.length,
      blank: rows.length - values.length,
      required: change?.required ?? false,
      unique: change?.unique ?? false,
      dateOrder,
      needsDateOrder,
    };
  });
}

/** Validates the `overrides` request field: a JSON array of ColumnOverride. */
export function parseOverrides(field: unknown): ColumnOverride[] {
  if (field === undefined || field === "") {
    return [];
  }
  const invalid = () => new AppError(400, "OVERRIDES", "Column settings could not be read.");
  let list: unknown;
  try {
    list = JSON.parse(String(field));
  } catch {
    throw invalid();
  }
  if (!Array.isArray(list)) {
    throw invalid();
  }
  return list.map((item) => {
    const { position, type, required, unique, dateOrder } = (item ?? {}) as Record<string, unknown>;
    const optionalBoolean = (v: unknown) => v === undefined || typeof v === "boolean";
    if (
      !Number.isInteger(position) ||
      (position as number) < 1 ||
      !(type === undefined || (TYPES as readonly unknown[]).includes(type)) ||
      !optionalBoolean(required) ||
      !optionalBoolean(unique) ||
      !(dateOrder === undefined || dateOrder === "DMY" || dateOrder === "MDY")
    ) {
      throw invalid();
    }
    return { position, type, required, unique, dateOrder } as ColumnOverride;
  });
}

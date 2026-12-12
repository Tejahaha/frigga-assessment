/**
 * Read CSV bytes and explain file-level problems.
 *
 * Takes: Uploaded bytes or decoded CSV text.
 * Returns: Parsed records and notices, or an AppError explaining why reading failed.
 * Expected: Detect separators outside quoted fields; preserve quoted commas and newlines.
 */
import { csvMessages, csvPolicy } from "./csv.policy.js";
// Turning uploaded bytes into CSV records, step by step:
//   1. decodeUtf8       bytes -> text        (refuses workbooks and non-UTF-8)
//   2. pickDelimiter    which character separates values (comma, or a detected ; tab |)
//   3. parseText        text -> records      (repairs a stray quote inside a value, explains anything else)
// Every refusal names the line and the cause, so the user knows exactly what to change.
import { parse, CsvError } from "csv-parse/sync";
import { AppError } from "./errors.js";

/** A note about something the reader handled on the user's behalf. Shown as information, not as an error. */
export type Notice = string;

export function decodeUtf8(input: Uint8Array): string {
  const startsWith = (...bytes: number[]) => bytes.every((byte, i) => input[i] === byte);
  // .xlsx is a zip archive; .xls is an OLE compound file.
  if (startsWith(0x50, 0x4b, 0x03, 0x04) || startsWith(0xd0, 0xcf, 0x11, 0xe0)) {
    throw new AppError(422, "EXCEL_FILE", csvMessages.excelFile);
  }
  const wrongEncoding = new AppError(422, "INVALID_UTF8", csvMessages.invalidUtf8);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(input);
  } catch {
    throw wrongEncoding;
  }
  // UTF-16 without a byte-order mark decodes "successfully" but is full of NULs.
  if (text.includes("\0")) {
    throw wrongEncoding;
  }
  return text;
}

const OTHER_DELIMITERS = [
  { char: ";", name: "semicolons (;)" },
  { char: "\t", name: "tabs" },
  { char: "|", name: "pipes (|)" },
] as const;

/**
 * Count separators outside quoted fields in the first logical header record.
 * Prefer comma when present; a header with no separators stays one column.
 */
export function pickDelimiter(text: string): {
  char: string;
  name: string;
} {
  const counts = new Map<string, number>(
    [",", ...OTHER_DELIMITERS.map((d) => d.char)].map((char) => [char, 0]),
  );
  let quoted = false,
    fieldStart = true;
  const header = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < header.length; i++) {
    const char = header[i];
    if (quoted) {
      if (char === '"') {
        if (header[i + 1] === '"') {
          i++;
        } else {
          quoted = false;
        }
      }
    } else if (char === "\r" || char === "\n") {
      break;
    } else if (char === '"' && fieldStart) {
      quoted = true;
      fieldStart = false;
    } else if (counts.has(char)) {
      counts.set(char, counts.get(char)! + 1);
      fieldStart = true;
    } else {
      fieldStart = false;
    }
  }
  if (counts.get(",")! > 0) {
    return { char: ",", name: "commas" };
  }
  const candidates = OTHER_DELIMITERS.map((d) => ({ ...d, count: counts.get(d.char)! }));
  const best = candidates.sort((a, b) => b.count - a.count)[0];
  return best.count > 0 ? best : { char: ",", name: "commas" };
}

/** Parses the text. A quote in the middle of a value is kept as a character; other quote problems are refused with the line. */
export function parseText(text: string): {
  records: string[][];
  notices: Notice[];
} {
  const delimiter = pickDelimiter(text);
  const notices: Notice[] =
    delimiter.char === "," ? [] : [csvMessages.convertedDelimiter(delimiter.name)];
  const options = {
    bom: true,
    delimiter: delimiter.char,
    relax_column_count: true, // wrong cell counts become row issues, not a file error
    skip_empty_lines: false,
    max_record_size: csvPolicy.maxFileBytes,
  };
  try {
    return { records: parse(text, options), notices };
  } catch (error) {
    if (!(error instanceof CsvError) || error.code !== "INVALID_OPENING_QUOTE") {
      throw explainParseError(error, text);
    }
  }
  // Only stray quotes inside values remain (Al"ice): read them as plain characters.
  const records: string[][] = parse(text, { ...options, relax_quotes: true });
  const lines = strayQuoteLines(text, delimiter.char);
  notices.push(csvMessages.strayQuotesKept(lines));
  return { records, notices };
}

/** Line numbers (1-based) where a quote appears inside a value that does not start with a quote. */
function strayQuoteLines(text: string, delimiter: string): number[] {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/);
  const hasStray = (line: string) =>
    line
      .split(delimiter)
      .some((value) => value.includes('"') && !value.trimStart().startsWith('"'));
  return lines.flatMap((line, i) => (hasStray(line) ? [i + 1] : []));
}

/** Line (1-based) of the quote that opens a value and is never closed. */
function unclosedQuoteLine(text: string): number {
  let open = false,
    line = 1,
    openedAt = 1;
  for (const char of text) {
    if (char === "\n") {
      line++;
    }
    if (char === '"') {
      open = !open; // a doubled "" toggles twice, so it never counts as opening
      if (open) {
        openedAt = line;
      }
    }
  }
  return openedAt;
}

function explainParseError(error: unknown, text: string): AppError {
  const line =
    error instanceof CsvError
      ? Number(
          (
            error as CsvError & {
              lines?: number;
            }
          ).lines,
        )
      : NaN;
  const code = error instanceof CsvError ? error.code : "";
  if (code === "CSV_QUOTE_NOT_CLOSED") {
    return new AppError(422, "CSV_SYNTAX", csvMessages.unclosedQuote(unclosedQuoteLine(text)));
  }
  if (code === "CSV_INVALID_CLOSING_QUOTE") {
    return new AppError(422, "CSV_SYNTAX", csvMessages.textAfterQuote(line));
  }
  return new AppError(
    422,
    "CSV_SYNTAX",
    csvMessages.csvSyntax(Number.isFinite(line) ? line : null),
  );
}

/** Why a file with fewer than two records cannot be checked, in the user's terms. */
export function explainTooShort(text: string, records: string[][]): AppError {
  if (text.replace(/^\uFEFF/, "").length === 0) {
    return new AppError(422, "EMPTY_CSV", csvMessages.emptyFile);
  }
  if (text.trim() === "") {
    return new AppError(422, "EMPTY_CSV", csvMessages.onlyBlankLines);
  }
  return new AppError(422, "EMPTY_CSV", csvMessages.headerOnly(records[0]?.length ?? 0));
}

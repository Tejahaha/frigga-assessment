/**
 * Own the CSV limits, inference rules and reusable CSV messages.
 *
 * Takes: No runtime input; consumers read these browser-safe constants.
 * Returns: Frozen csvPolicy and csvMessages definitions.
 * Expected: Keep browser guidance compatible with the API; server policy is authoritative.
 */
export const csvPolicy = Object.freeze({
  /** Maximum uploaded CSV size in bytes; affects browser selection, multipart limits, parser and Google imports. */
  maxFileBytes: 1_048_576,
  /** Maximum logical data records after the header; affects validation and file guidance. */
  maxDataRecords: 5_000,
  /** Maximum Unicode code points in any cell; affects whole-file validation. */
  maxFieldCodePoints: 4_096,
  /** Input extensions and MIME hints presented by the native file picker. */
  acceptedFileExtensions: Object.freeze([".csv"] as const),
  acceptedFileTypes: Object.freeze(["text/csv", ".csv"] as const),
  /** Maximum columns in the header. */
  maxColumns: 200,
  /** Maximum applied fixes per working copy. Bounds replay work and preview size. */
  maxOperations: 50,
  /** Multipart field cap in bytes for column settings and serialized fixes. */
  maxSettingsBytes: 1_048_576,
  /** Shape-only email rule; no deliverability claim. */
  emailPattern: "^[^\\s@]+@[^\\s@.]+(?:\\.[^\\s@.]+)+$",
  /** A column gets a non-text type when this share of at least `minValues` non-blank cells agrees. */
  inference: Object.freeze({ minValues: 5, agreement: 0.9 }),
  /** Header words that keep a column as text, however numeric it looks. */
  textHeaderWords: Object.freeze([
    "id",
    "code",
    "sku",
    "zip",
    "postal",
    "postcode",
    "pincode",
    "pin",
    "phone",
    "mobile",
    "account",
  ] as const),
  /** Header words that set the type when there are too few values to infer it. */
  typedHeaderWords: Object.freeze({ email: "email", date: "date" } as const),
});
export const csvMessages = Object.freeze({
  fileSize: (mebibytes: number) => `File exceeds ${mebibytes} MiB. Choose a smaller CSV.`,
  excelFile: "This is an Excel workbook. Save it as CSV (UTF-8), then upload the CSV.",
  convertedDelimiter: (name: string) =>
    `Values in this file are separated by ${name}, not commas. They were read that way; the cleaned CSV uses commas.`,
  strayQuotesKept: (lines: number[]) =>
    `A quote mark (") sits inside a value on line ${lines.join(", ")}. It was kept as part of the value.`,
  unclosedQuote: (line: number) =>
    `Line ${line} opens a quote (") that is never closed, so every line after it would merge into one value. Remove that quote or add the closing one, then upload again.`,
  textAfterQuote: (line: number) =>
    `Line ${line} has text right after a closing quote ("abc"x). Put a comma after the quote, or remove the quotes around that value.`,
  noHeader: "The first row looks like data. Add a header row that names each column.",
  tooManyColumns: (count: number) => `CSV exceeds ${count} columns.`,
  emptyFile: "This file is empty (0 bytes). Choose the CSV that has your data.",
  onlyBlankLines: "This file has only blank lines: no header and no data.",
  headerOnly: (columns: number) =>
    `Only a header row was found (${columns} column${columns === 1 ? "" : "s"}). Add at least one row of data below it.`,
  invalidUtf8: "Use a UTF-8 CSV file.",
  csvSyntax: (line: number | null) =>
    `The CSV structure could not be read${line ? ` at line ${line}` : ""}. Check the quotes and commas on that line.`,
  fileTooLarge: (mebibytes: number) => `CSV exceeds ${mebibytes} MiB.`,
  tooManyRecords: (count: number) => `CSV exceeds ${count.toLocaleString("en-US")} data records.`,
  fieldTooLong: (count: number) =>
    `A CSV field exceeds ${count.toLocaleString("en-US")} characters.`,
  uploadParts: "Upload one CSV file with the fields expected for this action.",
});

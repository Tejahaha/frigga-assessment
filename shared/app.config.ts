/** Shared, non-secret application policy. Runtime secrets are validated separately by the server. */
export const appConfig = Object.freeze({
  csv: Object.freeze({
    /** Maximum uploaded CSV size in bytes; affects browser selection, multipart limits, parser and Google imports. */
    maxFileBytes: 1_048_576,
    /** Maximum logical data records after the header; affects validation and file guidance. */
    maxDataRecords: 5_000,
    /** Maximum Unicode code points in any cell; affects whole-file validation. */
    maxFieldCodePoints: 4_096,
    /** Input extensions and MIME hints presented by the native file picker. */
    acceptedFileExtensions: Object.freeze([".csv"] as const),
    acceptedFileTypes: Object.freeze(["text/csv", ".csv"] as const),
    /** Required lowercase headers and their existing row-validation semantics. */
    columns: Object.freeze({
      name: Object.freeze({ required: true }),
      email: Object.freeze({ required: true, format: "^[^\\s@]+@[^\\s@.]+(?:\\.[^\\s@.]+)+$" }),
      department: Object.freeze({ required: true }),
    }),
  }),
  /** Persisted history: default and maximum GET /api/checks result counts. */
  history: Object.freeze({ pageSize: 20, maximumPageSize: 50 }),
  /** Google OAuth session/job lifetime, in milliseconds; sessions expire after inactivity. */
  googleSession: Object.freeze({ idleRetentionMs: 7_200_000 }),
  /** Paths shared by browser clients, Express registration and Google redirect construction. */
  apiRoutes: Object.freeze({
    health: "/api/health",
    ready: "/api/ready",
    checks: "/api/checks",
    googleStatus: "/api/google/status",
    googleStart: "/api/google/start",
    googleCallback: "/api/google/callback",
    imports: "/api/imports",
  }),
  /** User-facing policy messages used at more than one application boundary. */
  messages: Object.freeze({
    fileSize: (mebibytes: number) => `File exceeds ${mebibytes} MiB. Choose a smaller CSV.`,
    requiredHeaders: "Use exactly name, email, department in any order.",
    emptyCsv: "Include a header and at least one data record.",
    invalidUtf8: "Use a UTF-8 CSV file.",
    csvSyntax: "CSV quotes or record structure could not be read.",
    fileTooLarge: (mebibytes: number) => `CSV exceeds ${mebibytes} MiB.`,
    tooManyRecords: (count: number) => `CSV exceeds ${count.toLocaleString("en-US")} data records.`,
    fieldTooLong: (count: number) => `A CSV field exceeds ${count.toLocaleString("en-US")} characters.`,
    clientFileSize: (mebibytes: number, records: number) => `UTF-8 CSV, up to ${mebibytes} MiB and ${records.toLocaleString("en-US")} records.`,
    uploadSize: (mebibytes: number) => `Upload exactly one CSV file (up to ${mebibytes} MiB), with no extra fields.`,
  }),
} as const);

export type AppConfig = typeof appConfig;

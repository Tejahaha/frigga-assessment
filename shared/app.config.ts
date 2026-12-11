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
    textHeaderWords: Object.freeze(["id", "code", "sku", "zip", "postal", "postcode", "pincode", "pin", "phone", "mobile", "account"] as const),
    /** Header words that set the type when there are too few values to infer it. */
    typedHeaderWords: Object.freeze({ email: "email", date: "date" } as const),
  }),
  /** Persisted history: default and maximum GET /api/checks result counts. */
  history: Object.freeze({ pageSize: 20, maximumPageSize: 50 }),
  /** Google OAuth session/job lifetime, in milliseconds; sessions expire after inactivity. */
  googleSession: Object.freeze({ idleRetentionMs: 7_200_000 }),
  /** User draft caps (characters), provider request timeout and temporary send deduplication (ms). */
  gmail: Object.freeze({ subjectLength: 200, bodyLength: 8_000, composeUrlLength: 1_800, timeoutMs: 10_000, jobRetentionMs: 86_400_000, cookieRetentionMs: 2_592_000_000 }),
  /** ML sample requirements and CPU/numeric bounds. Lambda applies to both model types. */
  evaluation: Object.freeze({
    minimumRows: 50, minimumClassRows: 10, folds: 5, seed: 31987,
    lambda: 1, iterations: 160, maximumFeatures: 32, maximumMagnitude: 1e12,
  }),
  /** Requests permitted per identity in each fixed window, expressed in milliseconds. */
  rateLimits: Object.freeze({
    preview: Object.freeze({ requests: 30, windowMs: 60_000 }),
    send: Object.freeze({ requests: 10, windowMs: 600_000 }),
    evaluate: Object.freeze({ requests: 10, windowMs: 60_000 }),
  }),
  /** Paths shared by browser clients, Express registration and Google redirect construction. */
  apiRoutes: Object.freeze({
    health: "/api/health",
    ready: "/api/ready",
    checks: "/api/checks",
    checksPreview: "/api/checks/preview",
    checksEvaluate: "/api/checks/evaluate",
    googleStatus: "/api/google/status",
    googleStart: "/api/google/start",
    googleCallback: "/api/google/callback",
    imports: "/api/imports",
    gmailStatus: "/api/gmail/status",
    gmailStart: "/api/gmail/start",
    gmailCallback: "/api/gmail/callback",
    gmailSend: "/api/gmail/send",
    gmailDisconnect: "/api/gmail/disconnect",
  }),
  /** User-facing policy messages used at more than one application boundary. */
  messages: Object.freeze({
    fileSize: (mebibytes: number) => `File exceeds ${mebibytes} MiB. Choose a smaller CSV.`,
    excelFile: "This is an Excel workbook. Save it as CSV (UTF-8), then upload the CSV.",
    otherDelimiter: "Use a comma-separated file. This one looks separated by semicolons, tabs or pipes.",
    noHeader: "The first row looks like data. Add a header row that names each column.",
    tooManyColumns: (count: number) => `CSV exceeds ${count} columns.`,
    emptyCsv: "Include a header and at least one data record.",
    invalidUtf8: "Use a UTF-8 CSV file.",
    csvSyntax: "CSV quotes or record structure could not be read.",
    fileTooLarge: (mebibytes: number) => `CSV exceeds ${mebibytes} MiB.`,
    tooManyRecords: (count: number) => `CSV exceeds ${count.toLocaleString("en-US")} data records.`,
    fieldTooLong: (count: number) => `A CSV field exceeds ${count.toLocaleString("en-US")} characters.`,
    clientFileSize: (mebibytes: number, records: number) => `UTF-8 CSV, up to ${mebibytes} MiB and ${records.toLocaleString("en-US")} records.`,
    uploadSize: (mebibytes: number) => `Upload exactly one CSV file (up to ${mebibytes} MiB), with no extra fields.`,
    uploadParts: "Upload one CSV file with the fields expected for this action.",
  }),
} as const);

export type AppConfig = typeof appConfig;

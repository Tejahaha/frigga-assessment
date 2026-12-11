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
  /** Persisted history: default and maximum GET /api/v1/checks page sizes. */
  history: Object.freeze({ pageSize: 20, maximumPageSize: 50 }),
  /** User draft caps (characters), provider request timeout and temporary send deduplication (ms). */
  gmail: Object.freeze({ subjectLength: 200, bodyLength: 8_000, composeUrlLength: 1_800, timeoutMs: 10_000 }),
  /** ML sample requirements and CPU/numeric bounds. Lambda applies to both model types. */
  evaluation: Object.freeze({
    minimumRows: 50, minimumClassRows: 10, folds: 5, seed: 31987,
    lambda: 1, iterations: 160, maximumFeatures: 32, maximumMagnitude: 1e12,
  }),
  /** express-rate-limit windows (per user id when signed in, else per IP) and token buckets for heavy work. */
  rateLimits: Object.freeze({
    auth: Object.freeze({ limit: 20, windowMs: 300_000 }), // failed attempts per IP
    refresh: Object.freeze({ limit: 30, windowMs: 900_000 }),
    api: Object.freeze({ limit: 100, windowMs: 60_000 }),
    /** Uploads, previews, evaluations and imports share one bucket per user. */
    uploads: Object.freeze({ burst: 10, refillMs: 6_000 }),
    /** Outgoing email (Gmail sends, verification and reset mail) per user or address. */
    email: Object.freeze({ burst: 5, refillMs: 30_000 }),
  }),
  /** Account rules. Lifetimes in milliseconds. */
  auth: Object.freeze({
    passwordMinLength: 10,
    passwordMaxLength: 200,
    accessTokenMs: 900_000,
    refreshTokenMs: 604_800_000,
    verifyTokenMs: 86_400_000,
    resetTokenMs: 1_800_000,
    oauthStateMs: 600_000,
    lockout: Object.freeze({ failures: 10, windowMs: 900_000, waitMs: 300_000 }), // wrong passwords per account
  }),
  /** Background jobs: concurrency, attempts, backoff base and how long finished jobs stay readable. */
  jobs: Object.freeze({ concurrency: 2, maxAttempts: 3, backoffMs: 2_000, lockMs: 60_000, pollMs: 500, retentionMs: 3_600_000 }),
  /** Paths shared by browser clients, Express registration and OAuth redirect construction. */
  apiRoutes: Object.freeze({
    health: "/health",
    ready: "/ready",
    clientConfig: "/api/v1/client-config",
    signup: "/api/v1/auth/signup",
    login: "/api/v1/auth/login",
    refresh: "/api/v1/auth/refresh",
    logout: "/api/v1/auth/logout",
    logoutAll: "/api/v1/auth/logout-all",
    me: "/api/v1/auth/me",
    verifyEmail: "/api/v1/auth/verify-email",
    resendVerification: "/api/v1/auth/resend-verification",
    forgotPassword: "/api/v1/auth/forgot-password",
    resetPassword: "/api/v1/auth/reset-password",
    changePassword: "/api/v1/auth/change-password",
    deleteAccount: "/api/v1/auth/delete-account",
    googleLogin: "/api/v1/auth/google",
    googleLoginCallback: "/api/v1/auth/google/callback",
    checks: "/api/v1/checks",
    checksPreview: "/api/v1/checks/preview",
    checksEvaluate: "/api/v1/checks/evaluate",
    jobs: "/api/v1/jobs",
    googleStatus: "/api/v1/google/status",
    googleAuthorize: "/api/v1/google/authorize",
    googleCallback: "/api/v1/google/callback",
    googleDisconnect: "/api/v1/google/disconnect",
    imports: "/api/v1/imports",
    gmailStatus: "/api/v1/gmail/status",
    gmailAuthorize: "/api/v1/gmail/authorize",
    gmailCallback: "/api/v1/gmail/callback",
    gmailSend: "/api/v1/gmail/send",
    gmailDisconnect: "/api/v1/gmail/disconnect",
  }),
  /** User-facing policy messages used at more than one application boundary. */
  messages: Object.freeze({
    fileSize: (mebibytes: number) => `File exceeds ${mebibytes} MiB. Choose a smaller CSV.`,
    excelFile: "This is an Excel workbook. Save it as CSV (UTF-8), then upload the CSV.",
    convertedDelimiter: (name: string) => `Values in this file are separated by ${name}, not commas. They were read that way; the cleaned CSV uses commas.`,
    strayQuotesKept: (lines: number[]) => `A quote mark (") sits inside a value on line ${lines.join(", ")}. It was kept as part of the value.`,
    unclosedQuote: (line: number) => `Line ${line} opens a quote (") that is never closed, so every line after it would merge into one value. Remove that quote or add the closing one, then upload again.`,
    textAfterQuote: (line: number) => `Line ${line} has text right after a closing quote ("abc"x). Put a comma after the quote, or remove the quotes around that value.`,
    noHeader: "The first row looks like data. Add a header row that names each column.",
    tooManyColumns: (count: number) => `CSV exceeds ${count} columns.`,
    emptyFile: "This file is empty (0 bytes). Choose the CSV that has your data.",
    onlyBlankLines: "This file has only blank lines: no header and no data.",
    headerOnly: (columns: number) => `Only a header row was found (${columns} column${columns === 1 ? "" : "s"}). Add at least one row of data below it.`,
    invalidUtf8: "Use a UTF-8 CSV file.",
    csvSyntax: (line: number | null) => `The CSV structure could not be read${line ? ` at line ${line}` : ""}. Check the quotes and commas on that line.`,
    fileTooLarge: (mebibytes: number) => `CSV exceeds ${mebibytes} MiB.`,
    tooManyRecords: (count: number) => `CSV exceeds ${count.toLocaleString("en-US")} data records.`,
    fieldTooLong: (count: number) => `A CSV field exceeds ${count.toLocaleString("en-US")} characters.`,
    uploadParts: "Upload one CSV file with the fields expected for this action.",
  }),
} as const);

export type AppConfig = typeof appConfig;

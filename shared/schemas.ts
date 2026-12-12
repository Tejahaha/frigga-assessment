// Request schemas shared by the browser (inline form validation) and the server (trust boundary).
// Every object is strict: unknown fields are rejected, not ignored.
import { z } from "zod";
import { appConfig } from "./app.config.js";

/** Small deny-list of passwords that meet the length rule but are guessed first. */
// ponytail: static list; switch to a k-anonymity breach check (HIBP range API) if accounts start holding valuable data.
const COMMON_PASSWORDS = new Set([
  "1234567890", "12345678910", "0987654321", "1111111111", "0000000000", "1234512345", "123456789a", "a123456789",
  "qwertyuiop", "qwerty1234", "qwerty12345", "qwerty123456", "1q2w3e4r5t", "1qaz2wsx3edc", "zaq12wsxcde3", "qazwsxedcrfv",
  "asdfghjkl1", "zxcvbnm123", "123qweasdzxc", "abcdefghij", "abcd123456", "aaaaaaaaaa", "password12", "password123",
  "password1234", "password!!", "passw0rd123", "p@ssw0rd123", "passwordpassword", "iloveyou12", "iloveyou123",
  "letmein123", "welcome123", "welcome1234", "football123", "baseball123", "superman123", "starwars123", "sunshine123",
  "princess123", "dragon1234", "monkey12345", "trustno1234", "changeme123", "administrator", "admin12345",
  "computer123", "michael123", "jennifer123", "charlie123", "liverpool123", "chocolate1", "whatever123",
  "csvpreflight", "csvpreflight1", "preflight123", "anycsv1234", "anycsv12345",
]);

export const emailSchema = z.string().trim().toLowerCase().max(254).email("Enter a valid email address.");
export const passwordSchema = z.string()
  .min(appConfig.auth.passwordMinLength, `Use at least ${appConfig.auth.passwordMinLength} characters.`)
  .max(appConfig.auth.passwordMaxLength, `Use at most ${appConfig.auth.passwordMaxLength} characters.`)
  .refine((value) => !COMMON_PASSWORDS.has(value.toLowerCase()), "This password is too common. Choose another.");
/** Login accepts any stored password shape; rules apply only when a password is set. */
const anyPassword = z.string().min(1, "Enter your password.").max(appConfig.auth.passwordMaxLength);
const token = z.string().regex(/^[A-Za-z0-9_-]{32,128}$/, "This link is invalid. Request a new one.");

export const signupSchema = z.object({ email: emailSchema, password: passwordSchema }).strict();
export const loginSchema = z.object({ email: emailSchema, password: anyPassword }).strict();
export const emailOnlySchema = z.object({ email: emailSchema }).strict();
export const tokenSchema = z.object({ token }).strict();
export const resetPasswordSchema = z.object({ token, password: passwordSchema }).strict();
export const changePasswordSchema = z.object({ currentPassword: anyPassword, newPassword: passwordSchema }).strict();
export const deleteAccountSchema = z.object({ password: anyPassword.optional() }).strict();
export const emptySchema = z.object({}).strict();

/** Opaque cursor: the last item's id. */
export const historyQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(appConfig.history.maximumPageSize).default(appConfig.history.pageSize),
  cursor: z.string().regex(/^[a-f0-9]{24}$/).optional(),
}).strict();
export const idParamSchema = z.object({ id: z.string().regex(/^[a-f0-9]{24}$/) }).strict();
export const idempotencyKeySchema = z.string().uuid("Idempotency-Key must be a UUID.");

export const gmailSendSchema = z.object({
  sender: emailSchema,
  to: emailSchema,
  subject: z.string().max(appConfig.gmail.subjectLength).refine((value) => !/[\r\n\0]/.test(value)),
  body: z.string().max(appConfig.gmail.bodyLength).refine((value) => value.trim().length > 0),
}).strict();

export const importFieldsSchema = z.object({
  source: z.enum(["cleaned", "original"]),
  expectedRows: z.string().regex(/^\d+$/),
  datasetHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  overrides: z.string().optional(),
  operations: z.string().optional(),
}).strict();

/** First message of a failed parse, for inline form errors. */
export function firstIssue(result: { success: boolean; error?: z.ZodError }, field?: string): string {
  const issue = result.error?.issues.find((i) => !field || i.path[0] === field);
  return issue?.message ?? "";
}

/**
 * Account and session request validation.
 *
 * Takes: Untrusted request fields through Zod parse/safeParse.
 * Returns: Validated request values or field-level Zod issues.
 * Expected: Reject unknown fields; form validation is local, and the server validates requests independently.
 */
import { authPolicy } from "./auth.policy.js";
import { z } from "zod";

/** Small deny-list of passwords that meet the length rule but are guessed first. */
// Design note: static list; switch to a k-anonymity breach check (HIBP range API) if accounts start holding valuable data.
const COMMON_PASSWORDS = new Set([
  "1234567890",
  "12345678910",
  "0987654321",
  "1111111111",
  "0000000000",
  "1234512345",
  "123456789a",
  "a123456789",
  "qwertyuiop",
  "qwerty1234",
  "qwerty12345",
  "qwerty123456",
  "1q2w3e4r5t",
  "1qaz2wsx3edc",
  "zaq12wsxcde3",
  "qazwsxedcrfv",
  "asdfghjkl1",
  "zxcvbnm123",
  "123qweasdzxc",
  "abcdefghij",
  "abcd123456",
  "aaaaaaaaaa",
  "password12",
  "password123",
  "password1234",
  "password!!",
  "passw0rd123",
  "p@ssw0rd123",
  "passwordpassword",
  "iloveyou12",
  "iloveyou123",
  "letmein123",
  "welcome123",
  "welcome1234",
  "football123",
  "baseball123",
  "superman123",
  "starwars123",
  "sunshine123",
  "princess123",
  "dragon1234",
  "monkey12345",
  "trustno1234",
  "changeme123",
  "administrator",
  "admin12345",
  "computer123",
  "michael123",
  "jennifer123",
  "charlie123",
  "liverpool123",
  "chocolate1",
  "whatever123",
  "csvpreflight",
  "csvpreflight1",
  "preflight123",
  "anycsv1234",
  "anycsv12345",
]);
export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .email("Enter a valid email address.");
export const passwordSchema = z
  .string()
  .min(authPolicy.passwordMinLength, `Use at least ${authPolicy.passwordMinLength} characters.`)
  .max(authPolicy.passwordMaxLength, `Use at most ${authPolicy.passwordMaxLength} characters.`)
  .refine(
    (value) => !COMMON_PASSWORDS.has(value.toLowerCase()),
    "This password is too common. Choose another.",
  );
/** Login accepts any stored password shape; rules apply only when a password is set. */
const anyPassword = z.string().min(1, "Enter your password.").max(authPolicy.passwordMaxLength);
const token = z
  .string()
  .regex(/^[A-Za-z0-9_-]{32,128}$/, "This link is invalid. Request a new one.");
export const signupSchema = z.object({ email: emailSchema, password: passwordSchema }).strict();
export const loginSchema = z.object({ email: emailSchema, password: anyPassword }).strict();
export const emailOnlySchema = z.object({ email: emailSchema }).strict();
export const tokenSchema = z.object({ token }).strict();
export const resetPasswordSchema = z.object({ token, password: passwordSchema }).strict();
export const changePasswordSchema = z
  .object({ currentPassword: anyPassword, newPassword: passwordSchema })
  .strict();
export const deleteAccountSchema = z.object({ password: anyPassword.optional() }).strict();
export const emptySchema = z.object({}).strict();

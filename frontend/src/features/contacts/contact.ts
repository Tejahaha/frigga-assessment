/**
 * Find contact details that can safely be offered for a rejected row.
 *
 * Takes: Row cells, their column descriptions and an optional country dial code.
 * Returns: Distinct usable email addresses and phone numbers.
 * Expected: Do not turn identifiers or arbitrary text into phone numbers.
 */
import type { Column } from "../../shared/csv/types.js";
import { csvPolicy } from "../../shared/csv/csv.policy.js";
const EMAIL = new RegExp(csvPolicy.emailPattern, "u");
import type { Issue, Row } from "../../shared/csv/types.js";

export type RowContacts = {
  emails: string[];
  phones: string[];
};

/** A bare single address. Disallow separators and header syntax in addition to the CSV email rule. */
export function isContactEmail(value: string): boolean {
  return (
    EMAIL.test(value) &&
    !/[,;<>()[\]:"\\]/u.test(value) &&
    value.length <= 254 &&
    Array.from(value).every((char) => char >= " " && char !== "\x7f")
  );
}

export function validDialCode(value: string) {
  return /^\+[1-9]\d{0,2}$/.test(value);
}

export function findContacts(
  row: Row & {
    issues: Issue[];
  },
  columns: Pick<Column, "originalLabel" | "type">[],
  dialCode: string,
): RowContacts {
  const emails = new Set<string>();
  const phones = new Set<string>();
  const wrongWidth = row.issues.some(({ code }) => code === "WRONG_COLUMN_COUNT");
  row.cells.forEach((cell, index) => {
    const value = cell.trim();
    if (isContactEmail(value)) {
      emails.add(value);
    }
    // Allow common visual separators. Never strip arbitrary characters out of a value.
    if (!/^\+?[0-9 () .-]+$/.test(value)) {
      return;
    }
    const column = wrongWidth ? undefined : columns[index];
    const header = (column?.originalLabel ?? "").replace(/([a-z])([A-Z])/g, "$1 $2");
    const words = header.toLowerCase().split(/[^a-z0-9]+/);
    const phoneHeader = words.some((word) => ["phone", "mobile", "tel"].includes(word));
    if (
      words.some((word) =>
        ["id", "sku", "zip", "postal", "postcode", "pincode", "account"].includes(word),
      )
    ) {
      return;
    }
    if (column?.type === "number" && !phoneHeader) {
      return;
    }
    const digits = value.replace(/[ ().-]/g, "");
    const phone = value.startsWith("+")
      ? digits
      : validDialCode(dialCode) && phoneHeader
        ? dialCode + digits
        : "";
    if (/^\+[1-9]\d{7,14}$/.test(phone)) {
      phones.add(phone);
    }
  });
  return { emails: [...emails], phones: [...phones] };
}

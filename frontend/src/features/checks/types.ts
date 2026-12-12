import type { CheckResult, ColumnOverride, Operation } from "../../shared/csv/types.js";

/** One checked upload. `original` holds the exact uploaded bytes. */
export type Run = {
  version: number;
  /** Bumped by every recheck, so the choice and import key reset with the new rows. */
  revision?: number;
  overrides?: ColumnOverride[];
  operations?: Operation[];
  /** Keep the original counts and formula warnings after fixes change the working copy. */
  originalResult?: CheckResult;
  name: string;
  original: Blob;
  result: CheckResult;
};

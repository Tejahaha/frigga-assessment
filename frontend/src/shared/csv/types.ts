/** Browser-side API result types. The backend validates and produces these responses. */
export type Notice = string;


export type ColumnType = "text" | "number" | "date" | "email";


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


export type Issue = {
  /** 1-based column position, or null when the whole row is at fault. */
  position: number | null;
  code:
    | "WRONG_COLUMN_COUNT"
    | "DUPLICATE_ROW"
    | "REQUIRED"
    | "TYPE_CONFLICT"
    | "DUPLICATE_VALUE"
    | "INVALID_OPERAND";
  message: string;
  expected?: ColumnType;
  originalRecord?: number;
};


/** `record` is the 1-based line number in the file (header is record 1). */
export type Row = {
  record: number;
  cells: string[];
};


export type Dataset = {
  headers: string[];
  /** Things the reader fixed on the user's behalf (another delimiter, stray quotes). */
  notices: Notice[];
  rows: (Row & {
    originalWidth?: number;
    operationIssues?: Issue[];
  })[];
};


/** What is saved to history. Counts only, never row values or column names. */
export type Summary = {
  id: string;
  createdAt: string;
  templateVersion: string;
  counts: {
    total: number;
    passed: number;
    rejected: number;
  };
  errorCounts: Record<string, number>;
};


/** One run of the rules. Exists only in the response and the browser session. */
export type CheckResult = Omit<Summary, "id" | "createdAt"> & {
  /** Header cells exactly as in the file. */
  headers: string[];
  columns: Column[];
  passing: Row[];
  rejected: (Row & {
    issues: Issue[];
  })[];
  notices: Notice[];
  exportStatus: {
    allowed: boolean;
    reasons: {
      record: number;
      position: number;
      code: "FORMULA_PREFIX" | "DATE_ORDER";
    }[];
  };
};


export type CheckResponse = CheckResult & {
  saved: Summary | null;
};


export type Operation =
  | {
      kind: "remove_duplicates";
      position: number | null;
    }
  | {
      kind: "align_dates";
      position: number;
    }
  | {
      kind: "fill_blanks";
      position: number;
      value: string;
    }
  | {
      kind: "multiply";
      left: number;
      right: number;
      name: string;
    };


export type OperationEffect = {
  affectedRows: number;
  /** Changed values only. A removed row shows its first five cells. */
  examples: {
    record: number;
    before: string[];
    after: string[];
  }[];
};


export type PreviewResult = CheckResult & {
  effects: OperationEffect[];
  removed: number[];
};


export type EvaluationChoices = {
  candidate: number;
  target: number;
  task: "regression" | "classification";
  excluded: number[];
  independent: boolean;
};


export type Evaluation = {
  model: "Ridge regression" | "L2 logistic regression";
  metric: "Mean absolute error" | "Balanced accuracy";
  eligibleRows: number;
  excludedRows: {
    rejected: number;
    unusableTarget: number;
  };
  baselineFeatures: number[];
  candidate: number;
  dropped: {
    position: number;
    reason: string;
  }[];
  warnings: string[];
  baseline: number;
  enhanced: number;
  verdict: "improved" | "worse" | "no clear difference";
  folds: {
    rows: number;
    baseline: number;
    enhanced: number;
    improvement: number;
  }[];
};

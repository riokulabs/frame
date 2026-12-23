// What the caller hears of an action (RFC 23 rules 29, 34, 42 and 43).

export interface ActionFailure {
  readonly ok: false;
  readonly code: string;
  readonly message: string;
  /** Of the caller's own input. */
  readonly fields?: readonly string[];
  readonly hook?: string;
  readonly action?: string;
  /** The report has the same one. */
  readonly request?: string;
}

export type ActionAnswer =
  | {
      readonly ok: true;
      readonly output: Readonly<Record<string, unknown>>;
      /** Something was left out, because the caller may not read it. */
      readonly hidden: boolean;
      readonly repeated: boolean;
    }
  | ActionFailure;

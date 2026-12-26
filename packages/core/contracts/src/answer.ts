// What the caller hears of an action (RFC 23 rules 29, 34, 42 and 43).

export interface ActionFailure {
  readonly ok: false;
  readonly code: string;
  readonly message: string;
  /** What the caller can do: `fixOf(code)`, whoever gives the failure. */
  readonly fix?: string;
  /** Of the caller's own input. */
  readonly fields?: readonly string[];
  /** With `input.invalid`: what each field had to be. Never the value that came. `field` is empty for the whole input. */
  readonly faults?: readonly { readonly field: string; readonly expected: string }[];
  /** There are more than those in `faults`. */
  readonly more?: true;
  /**
   * With `data.version_conflict`, only for the record that the request is about: its version now, and the fields that
   * changed since the one that was sent, as far as the caller may read them.
   */
  readonly current?: { readonly version: number; readonly changed: readonly string[] };
  /** With `access.not_held`: what the caller lacks to hand out this role, with the names of the fields. No condition. */
  readonly missing?: readonly {
    readonly right: string;
    readonly fields?: readonly string[];
    /** You read such records only as they are now, and the role opens what they were before. */
    readonly history?: true;
  }[];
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

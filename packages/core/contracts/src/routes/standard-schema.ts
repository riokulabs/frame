// The part that the framework uses of a schema from another library, as https://standardschema.dev describes it. So Zod,
// Valibot, ArkType and others work, and the framework depends on none of them.

export interface StandardIssue {
  readonly message: string;
  readonly path?: readonly (PropertyKey | { readonly key: PropertyKey })[] | undefined;
}
export type StandardResult<Output> =
  { readonly value: Output; readonly issues?: undefined } | { readonly issues: readonly StandardIssue[] };

export interface StandardSchema<Output = unknown> {
  readonly "~standard": {
    readonly version: 1;
    readonly vendor: string;
    readonly validate: (value: unknown) => StandardResult<Output> | Promise<StandardResult<Output>>;
    /** Only for the compiler. */
    readonly types?: { readonly input: unknown; readonly output: Output } | undefined;
  };
}

/** What comes out of a schema, which may be something else than what went in. */
export type OutputOf<Schema extends StandardSchema> = NonNullable<Schema["~standard"]["types"]>["output"];

/** A body that nobody checks. Only a route for signed messages can have it: somebody whom the app trusts wrote it. */
export interface Unchecked<Body = unknown> extends StandardSchema<Body> {
  readonly isUnchecked: true;
}
export const unchecked = <Body>(): Unchecked<Body> => ({
  isUnchecked: true,
  "~standard": { version: 1, vendor: "unchecked", validate: (value) => ({ value: value as Body }) },
});

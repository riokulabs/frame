// The names of the collections that the tests of this repository use, listed as an app lists its own. So in a test,
// `ctx.data.note` is a collection, and not one that may be missing. `unknown` stands for fields that nobody has described.
import type {} from "@unpublished/contracts";

declare module "@unpublished/contracts" {
  interface Registry {
    readonly customer: unknown;
    readonly device: unknown;
    readonly note: unknown;
    readonly project: unknown;
    readonly stay: unknown;
    readonly task: unknown;
    readonly team: unknown;
    readonly ticket: unknown;
    readonly "core.member": unknown;
    readonly "csat.survey": unknown;
  }
}

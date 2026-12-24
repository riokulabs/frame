import type { CallReason } from "@unpublished/contracts";

/** Why there is no answer. Inside this package only. */
export class Failed extends Error {
  readonly reason: CallReason;

  constructor(reason: CallReason) {
    super(reason);
    this.reason = reason;
  }
}

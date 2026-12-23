// Whether an action may write, call and emit what it says. Nothing is checked yet.
import type { Model } from "@unpublished/schema";
import type { Draft } from "./from-code.ts";

/** Adds what is wrong to the report of each draft. */
export function checkEffects(_model: Model, _drafts: readonly Draft[]): void {}

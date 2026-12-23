// Whether the app lets a plugin write the collections of others. Nothing is checked yet.
import type { Model } from "@unpublished/schema";
import type { Author, Draft } from "./from-code.ts";
import type { Found } from "./place.ts";

/** Adds what is wrong to the report of each draft. Gives what is wrong in `mayWrite` itself. */
export const checkAllowed = (_model: Model, _authors: readonly Author[], _drafts: readonly Draft[]): Found[] => [];

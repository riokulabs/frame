import assert from "node:assert/strict";
import { test } from "node:test";
import type { Collection, Field, Model } from "@unpublished/schema";
import { model } from "../fixtures/helpdesk-model.ts";

const base = { owner: "app", id: "fld_x", name: "x" };
const value = { ...base, required: false, unique: false };
const relation = { ...value, type: "relation", target: { owner: "app", id: "col_x" } } as const;
const several = { ...base, type: "relation", many: true, target: { owner: "app", id: "col_x" } } as const;
const file = { ...base, type: "file", required: false, many: false, maxSize: 1, sizes: [], public: false } as const;
const state = { ...base, type: "state", initial: { owner: "app", id: "st_x" }, states: [], transitions: [] } as const;

// The compiler decides here: each line below a comment has one mistake, and an expected error that is absent is an error.
test("RFC 13: a model with one of these mistakes does not compile", () => {
  const right: Field[] = [
    { ...value, type: "string", max: 1 },
    { ...base, type: "number", unique: false },
    { ...relation, global: true },
    { ...relation, global: false, onDelete: "unlink" },
    { ...several, global: true },
    { ...several, global: false, onDelete: "unlink" },
    { ...file, kinds: ["jpg", "eml"] },
    state,
  ];
  const wrong: Field[] = [
    // @ts-expect-error A string has a longest length.
    { ...value, type: "string" },
    // @ts-expect-error A number is given by the framework, so nobody has to set it.
    { ...base, type: "number", unique: false, required: true },
    // @ts-expect-error A state cannot be unique.
    { ...state, unique: false },
    // @ts-expect-error A record of a global collection is not deleted with others.
    { ...relation, global: true, onDelete: "unlink" },
    // @ts-expect-error A record that points to several others does not go with one of them.
    { ...several, global: false, onDelete: "cascade" },
    // @ts-expect-error The framework does not know this kind of files.
    { ...file, kinds: ["exe"] },
    // @ts-expect-error What happens on a delete has to be said.
    { ...relation, global: false },
  ];
  const change = (finished: Model, collection: Collection) => {
    // @ts-expect-error A finished model does not change.
    collection.name = "other";
    // @ts-expect-error Its lists do not change either.
    finished.collections.push(collection);
  };
  assert.deepEqual([right.length, wrong.length, typeof change, model.format], [8, 7, "function", 1]);
});

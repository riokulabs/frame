// Three finished migrations in their order, and one that starts where the second does. The hashes are from another
// program: SHA-256 of the content without `hash`, as JSON without spaces and with sorted keys.
import type { Migration } from "../../src/plan/migration.ts";
import { app, collection, modelOf } from "./helpdesk-model.ts";

const note = collection(app("col_note"), "note", []);
const empty = { format: 1, changes: [], adopted: [], packages: {}, model: modelOf(note), hidden: [] } as const;

export const first: Migration = {
  ...empty,
  after: null,
  hash: "sha256:416c85a60aed00308494abcad2efb8ec16b3a45729e5590531382e817eec1ae6",
};
export const second: Migration = {
  ...empty,
  after: "sha256:416c85a60aed00308494abcad2efb8ec16b3a45729e5590531382e817eec1ae6",
  packages: { csat: "@example/csat" },
  hash: "sha256:aad2ba099723eea1f94451c240c9276cd3c36d9de949a7f8c59bac8be08e85f7",
};
export const third: Migration = {
  ...empty,
  after: "sha256:aad2ba099723eea1f94451c240c9276cd3c36d9de949a7f8c59bac8be08e85f7",
  hash: "sha256:da888c3f7267c25c7c068b9e68adf5d4d3a2578e0db59a8e48c58e6132bc9fd1",
};
export const rival: Migration = {
  ...empty,
  after: "sha256:416c85a60aed00308494abcad2efb8ec16b3a45729e5590531382e817eec1ae6",
  hash: "sha256:0eb376485f3ff5a5d0da3921b3ef4a80c11481aabd85bcbdb0dffd0ffaf6a6d9",
};

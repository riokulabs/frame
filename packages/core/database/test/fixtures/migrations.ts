// Three finished migrations in their order, and one that starts where the second does. The hashes are from another
// program: SHA-256 of the content without `hash`, as JSON without spaces and with sorted keys.
import type { Json } from "@unpublished/contracts";
import type { Collection } from "@unpublished/schema";
import type { Change } from "../../src/plan/compare.ts";
import type { Migration } from "../../src/plan/migration.ts";
import { app } from "./helpdesk-model.ts";
import { realCollection, realModel } from "./real-model.ts";

const area = realCollection(app("col_area"), "area", []);
const note = realCollection(app("col_note"), "note", []);
const team = realCollection(app("col_team"), "team", []);
const user = realCollection(app("col_user"), "user", []);

const added = ({ pointedAtBy: _, ...value }: Collection): Change => ({
  ...{ collection: { owner: value.owner, id: value.id }, change: "add", to: { value } as unknown as Json },
  ...{ runs: ["expand"], cost: { postgres: "instant", mariadb: "instant" }, loss: false },
});

export const first: Migration = {
  ...{ format: 1, after: null, changes: [added(note)], model: realModel(note) },
  ...{ adopted: [], packages: {}, hidden: [] },
  hash: "sha256:aa7e418eb2d6e9e63702789afcb5021c75ae26664bd627951c2d09d81803dc47",
};
export const second: Migration = {
  ...{
    format: 1,
    after: "sha256:aa7e418eb2d6e9e63702789afcb5021c75ae26664bd627951c2d09d81803dc47",
    changes: [added(team)],
    model: realModel(note, team),
  },
  ...{ adopted: [], packages: {}, hidden: [] },
  hash: "sha256:85925e6d3a07b6f9160ed940a724b200aeaa7ccc8806c4a7ab37f07beb1d49ac",
};
export const third: Migration = {
  ...{
    format: 1,
    after: "sha256:85925e6d3a07b6f9160ed940a724b200aeaa7ccc8806c4a7ab37f07beb1d49ac",
    changes: [added(user)],
    model: realModel(note, team, user),
  },
  ...{ adopted: [], packages: {}, hidden: [] },
  hash: "sha256:cc5509d456a4a4f07d2d096aa6c5333085ed1f77fdf681a02960121297a47fa1",
};
export const rival: Migration = {
  ...{
    format: 1,
    after: "sha256:aa7e418eb2d6e9e63702789afcb5021c75ae26664bd627951c2d09d81803dc47",
    changes: [added(area)],
    model: realModel(area, note),
  },
  ...{ adopted: [], packages: {}, hidden: [] },
  hash: "sha256:45ef0a4082caaea23d4122dd498d0273d421b0eeb90a8a09fd689b5d2270dbdd",
};

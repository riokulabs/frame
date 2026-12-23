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
  hash: "sha256:4cc941e22743b939b4f04f0283c3f5ef3336055c29e92fb782fa0bf708c9bdeb",
};
export const second: Migration = {
  ...{
    format: 1,
    after: "sha256:4cc941e22743b939b4f04f0283c3f5ef3336055c29e92fb782fa0bf708c9bdeb",
    changes: [added(team)],
    model: realModel(note, team),
  },
  ...{ adopted: [], packages: {}, hidden: [] },
  hash: "sha256:cb14de8f1c7d215d648279c9ebb41210ef48a200e2dfca1b0ce97c33f1c84a19",
};
export const third: Migration = {
  ...{
    format: 1,
    after: "sha256:cb14de8f1c7d215d648279c9ebb41210ef48a200e2dfca1b0ce97c33f1c84a19",
    changes: [added(user)],
    model: realModel(note, team, user),
  },
  ...{ adopted: [], packages: {}, hidden: [] },
  hash: "sha256:490d3882411cfd5be78a85bf1e457f79db9c071075cb8fb0a785ecfbeb9571aa",
};
export const rival: Migration = {
  ...{
    format: 1,
    after: "sha256:4cc941e22743b939b4f04f0283c3f5ef3336055c29e92fb782fa0bf708c9bdeb",
    changes: [added(area)],
    model: realModel(area, note),
  },
  ...{ adopted: [], packages: {}, hidden: [] },
  hash: "sha256:5501e5792399ee6817b2638645c252d7640d06d795dce6f284cc4271b945e613",
};

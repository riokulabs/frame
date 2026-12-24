// A collection with two states that move apart from each other, and who may do what with it.
import { allow, type CatalogAction, defineRestriction } from "@unpublished/contracts";
import type { Collection, Field } from "@unpublished/schema";

const app = (id: string) => ({ owner: "app", id });
const base = (name: string) => ({ ...app(`fld_${name}`), name });
const text = (name: string): Field => ({ ...base(name), type: "string", max: 20, required: false, unique: false });
const states = [
  { id: "st_new", name: "fresh", category: "new", effects: [] },
  { id: "st_ok", name: "approved", category: "done", effects: [] },
  { id: "st_shut", name: "shut", category: "done", effects: ["locked"] },
] as const;
const moving = (action: string, from: string[], to: string, require: string[] = []) => ({
  ...{ ...app(`tr_${action}`), action, from: from.map(app), to: app(to) },
  require: require.map((name) => app(`fld_${name}`)),
});

export const claim: Collection = {
  ...{ ...app("col_claim"), name: "claim", plural: "claims", scope: "workspace", mode: "normal", extendable: true },
  ...{ indexes: [], pointedAtBy: [] },
  fields: [
    ...[text("title"), text("reason"), text("team")],
    {
      ...{ ...base("status"), type: "state", states, initial: app("st_new") },
      transitions: [
        moving("approve", ["st_new"], "st_ok", ["reason"]),
        moving("shut", ["st_new", "st_ok"], "st_shut"),
        moving("reopen", ["st_shut"], "st_new"),
        // It begins and ends in the state that locks.
        moving("explain", ["st_shut"], "st_shut", ["reason"]),
        { ...moving("announce", ["st_new"], "st_ok"), event: "announced" },
      ],
    },
    {
      ...{ ...base("review"), type: "state", states, initial: app("st_new") },
      transitions: [moving("check", ["st_new"], "st_ok")],
    },
  ],
};
const moves = ["approve", "shut", "reopen", "explain", "announce", "check"].map((name) => `claim.${name}`);

const fields = ["title", "reason", "team"];
const every = [...fields, "status", "review"];
export const claimRoles = {
  "claims-clerk": [
    ...["claim.create", "claim.update"].map((right) => allow(right, { fields })),
    ...[allow("claim.read", { fields: every }), ...moves.map((right) => allow(right))],
  ],
  "claims-blind": [
    allow("claim.read", { fields: ["title"] }),
    ...moves.map((right) => allow(right)),
    allow("claim.update", { fields: ["title"] }),
  ],
  "claims-reader": [allow("claim.read", { fields: every })],
  "claims-of-blue": [
    allow("claim.read", { fields: every }),
    allow("claim.approve", {
      where: ({ record }) => record.team.eq("blue"),
      check: ({ record }) => record.reason.eq("good"),
    }),
  ],
};
export const claimsStay = defineRestriction("claim.approve", {
  ...{ must: ({ record }) => record.title.ne("disputed"), message: "A disputed claim is not approved." },
});

/** `onOne` makes the entry of an action that is about one record. */
export const claimActions = (
  onOne: (collection: string, name: string, more: Partial<CatalogAction>) => CatalogAction,
) =>
  ["claim.update", ...moves].map((name) =>
    onOne("claim", name, {
      ...{ source: name === "claim.update" ? "collection" : "transition", takesVersion: true, changes: ["claim"] },
    }),
  );

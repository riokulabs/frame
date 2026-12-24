// Who may delete what of the desk.
import { allow, type CatalogAction, defineRestriction } from "@unpublished/contracts";

const names = ["ticket", "customer", "task", "event", "sample"] as const;
const all = names.map((name) => allow(`${name}.delete`));
const readsTitle = allow("ticket.read", { fields: ["title"] });
export const deletingRoles = {
  deleter: [
    ...all,
    ...[readsTitle, allow("customer.read", { fields: ["name"] }), allow("event.read", { fields: ["label"] })],
    ...[allow("sample.read", { fields: ["count"] }), allow("task.read", { fields: ["title"] })],
  ],
  // The others of these tickets can be read, and not deleted.
  "deleter-of-support": [allow("ticket.delete", { where: ({ record }) => record.team.eq("support") }), readsTitle],
  // The others are hidden.
  "deleter-in-support": [
    allow("ticket.delete"),
    allow("ticket.read", { fields: ["title"], where: ({ record }) => record.team.eq("support") }),
  ],
};
export const keptStays = defineRestriction("ticket.delete", {
  ...{ must: ({ record }) => record.title.ne("kept"), message: "A ticket that is called kept stays." },
});

/** `onOne` makes the entry of an action that is about one record. */
export const deletingActions = (
  onOne: (collection: string, name: string, more: Partial<CatalogAction>) => CatalogAction,
) => names.map((name) => onOne(name, `${name}.delete`, { source: "collection", takesVersion: true, deletes: [name] }));

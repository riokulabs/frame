// The actions that follow from the helpdesk's model, written by hand.
import type { CatalogAction, CatalogField } from "@unpublished/contracts";

type Flag = "required" | "nullable" | "notEmpty";
export const field = (type: CatalogField["type"], settings: object, ...flags: Flag[]): CatalogField => ({
  type,
  settings: { ...settings },
  required: flags.includes("required"),
  nullable: flags.includes("nullable"),
  notEmpty: flags.includes("notEmpty"),
});
const target = (name: string) => ({ id: field("id", { collection: name, target: true }, "required") });
/** Whoever creates a record may choose its ID. */
const chosen = (name: string) => ({ id: field("id", { collection: name, new: true }) });
const changed = (name: string) => ({
  id: field("id", { collection: name }, "required"),
  version: field("integer", {}, "required"),
});
const nothing = { writes: [], creates: [], changes: [], deletes: [], restores: [], rounds: {}, calls: [], emits: [] };
/** What most actions have in common. */
const usual = (name: string) => ({
  ...({
    name,
    owner: "app",
    source: "collection",
    version: 1,
    takesVersion: true,
    systemWorkspaceOnly: false,
  } as const),
  ...nothing,
  permissions: [name],
  risk: "low" as const,
});

const priority = { options: ["low", "normal", "high"] };
/** It takes no version: nobody can change a record while it is deleted. */
const restoring = (name: string) => ({
  summary: `Restore a deleted record of ${name}`,
  input: target(name),
  output: changed(name),
  target: "id",
  takesVersion: false,
  writes: [name],
  restores: [name],
});
/** A transition that asks for nothing but the ticket. */
const stateOnly = (action: string): CatalogAction => ({
  ...usual(`ticket.${action}`),
  source: "transition",
  summary: `Run ${action} on a record of ticket`,
  input: target("ticket"),
  output: {
    ...changed("ticket"),
    status: field("state", { field: "ticket.status", states: ["open", "waiting", "closed"] }, "required"),
  },
  target: "id",
  writes: ["ticket.status"],
  changes: ["ticket.status"],
});
export const ofTicket: CatalogAction[] = [
  {
    ...usual("ticket.close"),
    source: "transition",
    summary: "Run close on a record of ticket",
    input: { ...target("ticket"), resolution: field("text", {}, "notEmpty") },
    output: {
      ...changed("ticket"),
      status: field("state", { field: "ticket.status", states: ["open", "waiting", "closed"] }, "required"),
    },
    target: "id",
    writes: ["ticket.resolution", "ticket.status"],
    changes: ["ticket.resolution", "ticket.status"],
    emits: ["ticket.closed"],
  },
  {
    ...usual("ticket.create"),
    summary: "Create a record of ticket",
    input: {
      ...chosen("ticket"),
      subject: field("string", { max: 200 }, "required", "notEmpty"),
      priority: field("enum", { ...priority, default: "normal" }),
      requester: field("id", { collection: "customer" }, "required"),
      assignee: field("id", { collection: "core.member" }, "nullable"),
      resolution: field("text", {}, "nullable"),
    },
    output: changed("ticket"),
    takesVersion: false,
    writes: ["ticket"],
    creates: ["ticket"],
  },
  {
    ...usual("ticket.delete"),
    summary: "Delete a record of ticket",
    input: target("ticket"),
    output: { id: field("id", { collection: "ticket" }, "required") },
    target: "id",
    writes: ["ticket"],
    deletes: ["ticket"],
    risk: "risky",
  },
  stateOnly("reopen"),
  { ...usual("ticket.restore"), ...restoring("ticket") },
  {
    ...usual("ticket.update"),
    summary: "Change a record of ticket",
    input: {
      ...target("ticket"),
      subject: field("string", { max: 200 }, "notEmpty"),
      priority: field("enum", priority),
      requester: field("id", { collection: "customer" }),
      assignee: field("id", { collection: "core.member" }, "nullable"),
      resolution: field("text", {}, "nullable"),
    },
    output: changed("ticket"),
    target: "id",
    writes: ["ticket.assignee", "ticket.priority", "ticket.requester", "ticket.resolution", "ticket.subject"],
    changes: ["ticket.assignee", "ticket.priority", "ticket.requester", "ticket.resolution", "ticket.subject"],
  },
  stateOnly("wait"),
];
export const ofMessage: CatalogAction = {
  ...usual("message.create"),
  summary: "Create a record of message",
  input: {
    ...chosen("message"),
    ticket: field("id", { collection: "ticket" }, "required"),
    body: field("text", {}, "required", "notEmpty"),
    internal: field("boolean", { default: false }, "nullable"),
  },
  output: changed("message"),
  takesVersion: false,
  writes: ["message"],
  creates: ["message"],
};
const global = (name: string) => ({ ...usual(name), systemWorkspaceOnly: true, risk: "risky" as const });
// `plan` is global, so each of its actions reaches every workspace.
export const ofPlan: CatalogAction[] = [
  {
    ...global("plan.create"),
    summary: "Create a record of plan",
    input: { ...chosen("plan"), name: field("string", { max: 100 }, "required", "notEmpty") },
    output: changed("plan"),
    takesVersion: false,
    writes: ["plan"],
    creates: ["plan"],
  },
  {
    ...global("plan.delete"),
    summary: "Delete a record of plan",
    input: target("plan"),
    output: { id: field("id", { collection: "plan" }, "required") },
    target: "id",
    writes: ["plan"],
    deletes: ["plan"],
  },
  { ...global("plan.restore"), ...restoring("plan") },
  {
    ...global("plan.update"),
    summary: "Change a record of plan",
    input: { ...target("plan"), name: field("string", { max: 100 }, "notEmpty") },
    output: changed("plan"),
    target: "id",
    writes: ["plan.name"],
    changes: ["plan.name"],
  },
  {
    ...global("plan.withdraw"),
    source: "transition",
    summary: "Run withdraw on a record of plan",
    input: target("plan"),
    output: {
      ...changed("plan"),
      status: field("state", { field: "plan.status", states: ["offered", "withdrawn"] }, "required"),
    },
    target: "id",
    writes: ["plan.status"],
    changes: ["plan.status"],
  },
];
export const ofSurvey: CatalogAction[] = [
  {
    ...usual("csat.survey.create"),
    owner: "csat",
    summary: "Create a record of csat.survey",
    input: {
      ...chosen("csat.survey"),
      ticket: field("id", { collection: "ticket" }, "required"),
      score: field("integer", { min: 1, max: 5 }, "nullable"),
    },
    output: changed("csat.survey"),
    takesVersion: false,
    writes: ["csat.survey"],
    creates: ["csat.survey"],
  },
  {
    ...usual("csat.survey.delete"),
    owner: "csat",
    summary: "Delete a record of csat.survey",
    input: target("csat.survey"),
    output: { id: field("id", { collection: "csat.survey" }, "required") },
    target: "id",
    writes: ["csat.survey"],
    deletes: ["csat.survey"],
    risk: "risky",
  },
  { ...usual("csat.survey.restore"), owner: "csat", ...restoring("csat.survey") },
  {
    ...usual("csat.survey.update"),
    owner: "csat",
    summary: "Change a record of csat.survey",
    input: {
      ...target("csat.survey"),
      ticket: field("id", { collection: "ticket" }),
      score: field("integer", { min: 1, max: 5 }, "nullable"),
    },
    output: changed("csat.survey"),
    target: "id",
    writes: ["csat.survey.score", "csat.survey.ticket"],
    changes: ["csat.survey.score", "csat.survey.ticket"],
  },
];

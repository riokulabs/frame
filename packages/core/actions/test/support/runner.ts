// A small app whose actions a test can run, with `data` in memory.
import assert from "node:assert/strict";
import { makeAccess } from "@unpublished/access";
import {
  type ActionReport,
  type ActionRequest,
  makeCatalog,
  makeRunner,
  type Runner,
  type RunnerOptions,
} from "@unpublished/actions";
import {
  type ActionDefinition,
  allow,
  type CatalogField,
  defineRole,
  fixOf,
  type Grant,
  type JobDefinition,
  job,
  type Settings,
} from "@unpublished/contracts";
import { collection, modelOf } from "../fixtures/helpdesk-model.ts";
import { type MemoryOptions, memoryData, principalsIn } from "./memory-data.ts";

const optional = { required: false, unique: false } as const;
const own = (name: string) => ({ owner: "app", id: `fld_${name}`, name }) as const;
export const model = modelOf([
  collection("csat.survey", [{ ...own("title"), owner: "csat", type: "string", max: 200, ...optional }], {
    ...{ owner: "csat", id: "col_survey" },
  }),
  collection("note", [
    { ...own("title"), type: "string", max: 200, required: true, unique: false },
    { ...own("billing"), type: "string", max: 200, ...optional },
  ]),
  collection("task", [
    { ...own("title"), type: "string", max: 200, ...optional },
    {
      ...{ ...own("status"), type: "state", initial: { owner: "app", id: "st_open" }, transitions: [] },
      states: [{ id: "st_open", name: "open", category: "active", effects: [] }],
    },
  ]),
]);

export const [ana, tom] = ["ana", "tom"].map((member) => ({ kind: "member", member }) as const) as [
  { kind: "member"; member: "ana" },
  { kind: "member"; member: "tom" },
];
export const settings: Settings = { get: () => "hunter2" as never };

/** Each failure has the `fix` of its code. It is taken off here, so no test has to repeat that sentence. */
export function withoutFix<Answer extends object>(answer: Answer): Answer {
  if (!("code" in answer)) {
    return answer;
  }
  const { fix, ...others } = answer as Answer & { readonly fix?: string };
  assert.equal(fix, fixOf(String(answer.code)));
  return others as unknown as Answer;
}
export const checkingFix = (runner: Runner): Runner => ({
  ...runner,
  runAction: async (request) => withoutFix(await runner.runAction(request)),
  dryRun: async (request) => withoutFix(await runner.dryRun(request)),
});

/** A job as the runner knows it. `definition` is what code hands to `later`. */
export const knownJob = (
  name: string,
  input: Readonly<Record<string, CatalogField>> = {},
  more: { readonly owner?: string; readonly runsAs?: string } = {},
) => ({ name, input, definition: job(name, { run() {} }) as JobDefinition, ...more });
type KnownForTest = ReturnType<typeof knownJob>;

export interface AppOptions extends Partial<Omit<MemoryOptions, "names">> {
  readonly definitions?: readonly ActionDefinition[];
  /** Made with `knownJob`. */
  readonly jobs?: readonly KnownForTest[];
  /** What the role `writer` may do beside each action from code. */
  readonly rights?: readonly (string | Grant)[];
  /** The rights of the role `later`, which nobody has unless `roles` or `more` says so. */
  readonly later?: readonly Grant[];
  readonly roles?: Readonly<Record<string, readonly string[]>>;
  readonly more?: Partial<RunnerOptions>;
}

/** In workspace A, Ana has the role `writer`, which may do everything here. Tom has none. `robot` is for `runsAs`. */
export function appOf({
  definitions = [],
  jobs = [],
  rights = [],
  later = [],
  roles,
  more,
  ...memory
}: AppOptions = {}) {
  const [ofPlugin = [], own = []] = [true, false].map((isOfPlugin) =>
    definitions.filter(({ name }) => name.startsWith("csat.") === isOfPlugin),
  );
  const made = makeCatalog(model, [
    { owner: "app", definitions: own },
    ...(ofPlugin.length === 0 ? [] : [{ owner: "csat", package: "csat", definitions: ofPlugin }]),
  ]);
  assert.ok(made.ok, JSON.stringify(made));
  const grants = ["note.create", ...rights, ...definitions.map(({ name }) => name)].map((right) =>
    typeof right === "string" ? allow(right) : right,
  );
  const access = makeAccess({
    ...{ model, catalog: made.actions.catalog, plugins: [], shown: () => ({ and: [] }), holdsSecret: () => false },
    own: [
      { file: "access/roles.ts", name: "writer", value: defineRole("writer", { grants }) },
      { file: "access/roles.ts", name: "robot", value: defineRole("robot", { grants: [allow("note.create")] }) },
      { file: "access/roles.ts", name: "later", value: defineRole("later", { grants: later }) },
    ],
  });
  assert.ok(access.ok, JSON.stringify(access));
  const data = memoryData({ names: ["core.member", "csat.survey", "note", "task"], ...memory });
  const reports: ActionReport[] = [];
  const outcome = makeRunner({
    ...{ actions: made.actions, model, plugins: [], hooks: [], access: access.access, data },
    run: new Map(definitions.map(({ name, run }) => [name, run])),
    jobs: new Map(jobs.map((one) => [one.name, one])),
    principalsOf: principalsIn(roles ?? { "A ana": ["writer"] }),
    contextOf: () => ({ settings, use: () => assert.fail() }),
    report: (entry) => reports.push(entry),
    ...more,
  });
  assert.ok(outcome.ok, JSON.stringify(outcome));
  const runner = checkingFix(outcome.runner);
  const run = (action: string, input: unknown, request: Partial<ActionRequest> = {}) =>
    runner.runAction({ workspaceId: "A", asker: ana, cause: "request", action, input, ...request });
  return { run, runner, unchecked: outcome.runner, data, reports, actions: made.actions };
}

/** An error for the caller, without its message. */
export const codeOf = (answer: object) => ("code" in answer ? answer.code : answer);

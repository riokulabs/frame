// The status of each code, and what is said about it if nobody says more (RFC 36 rules 33 and 35).

export interface CodeStatus {
  /** The one to answer with. A code that only a developer or operator may see is `system.unexpected` here. */
  readonly code: string;
  readonly status: number;
  /** For an answer without a message of its own. */
  readonly title: string;
  /** The same request can work later. For `system.outcome_unknown` it depends on the actions of the request. */
  readonly retry: boolean;
}

/** The first line that fits counts. A name with a dot at its end stands for every code of that area. */
const lines: readonly (readonly [status: number, ...names: string[]])[] = [
  [403, "auth.cross_site", "auth.missing_scope"],
  [401, "auth."],
  [404, "workspace.not_found", "data.not_found", "action.unknown", "request.unknown_address"],
  [405, "request.wrong_method"], // RFC 37 rule 4.
  [500, "action.failed", "action.hook_failed", "action.undeclared", "action.too_deep", "system.unexpected"],
  [503, "action.too_slow", "workspace.unavailable", "system.", "database."],
  [403, "access.", "workspace.", "approval."],
  [408, "request.too_slow"],
  [413, "request.too_large"],
  [422, "request.key_reused", "input.", "money.", "decimal."],
  [422, "data.query_too_large", "data.query_too_slow", "data.page_mark_invalid"],
  [409, "request.in_progress", "request.replay_unavailable"],
  [400, "request."],
  [412, "data.version_conflict"],
  [428, "data.version_required"],
  [429, "limit."],
  [409, "migration.unknown_state", "migration.release_too_old"], // The others are for operators.
  [409, "action.", "state.", "data.", "allocation.", "settings.not_set_up"],
];

/** For each code that `http` gives itself, and for one that an edge gives without a text. */
const titles: ReadonlyMap<string, string> = new Map([
  ["request.invalid", "This request cannot be read."],
  ["request.unknown_address", "There is nothing at this address."],
  ["request.wrong_method", "This address does not take this method."],
  ["request.too_large", "This request is too large."],
  ["request.too_slow", "The request did not arrive in time. Send it again."],
  ["auth.cross_site", "Requests from other websites are not allowed here."],
  ["auth.required", "Sign in, or send a token."],
  ["workspace.not_found", "There is no such workspace, or you do not belong to it."],
  ["workspace.unavailable", "This workspace cannot be used right now. Try again later."],
  ["access.denied", "You may not do this."],
  ["data.not_found", "There is no such record, or you may not see it."],
  ["system.busy", "The app cannot take this request right now. Send it again."],
  ["system.outcome_unknown", "It is not known whether this was saved."],
  ["system.unexpected", "Something went wrong in the app."],
]);
const otherTitle = "The request failed.";

const canWorkLater: readonly string[] = [
  ...["system.busy", "request.in_progress", "request.too_slow", "limit.exceeded", "workspace.unavailable"],
];

/** Anything else is no code of ours. */
const form = /^([a-z]+\.)[a-z]+(?:_[a-z]+)*$/;

/** What to answer for a code. It takes any text, because an edge gives it. */
export function statusOf(code: string): CodeStatus {
  const area = form.exec(code)?.[1];
  const line =
    area === undefined ? undefined : lines.find(([, ...names]) => names.includes(code) || names.includes(area));
  if (line === undefined) {
    return statusOf("system.unexpected");
  }
  return { code, status: line[0], title: titles.get(code) ?? otherTitle, retry: canWorkLater.includes(code) };
}

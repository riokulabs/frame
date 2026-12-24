// What a caller can do about a failure: one sentence for each code (RFC 23 rule 55).

const byNumber = "Give the number in `request` to whoever runs the app. They find the reason with it.";

/** None holds a value or a name. What only one request knows stands in its message, `fields`, `faults` and `current`. */
const fixes: ReadonlyMap<string, string> = new Map([
  ["access.denied", "Ask whoever manages the roles for the right to do this."],
  ["access.field_denied", "Leave out the fields in `fields`, or ask whoever manages the roles for the right to them."],
  [
    "access.field_not_readable",
    "Leave out this field, or ask whoever manages the roles for the right to read it on every record.",
  ],
  ["access.too_many_tokens", "Stop a token that is not used."],
  ["action.failed", byNumber],
  ["action.hook_failed", byNumber],
  ["action.not_available", "Do it without this part."],
  ["action.too_deep", byNumber],
  ["action.too_slow", "Do less at once."],
  ["action.undeclared", byNumber],
  ["action.unknown", "Look up the name of the action in the description of the app."],
  ["approval.not_available", "Let a person do it in the app."],
  ["auth.cross_site", "Send it from a page of the app. Whoever runs the app can allow the address of another page."],
  ["auth.failed", "Check the address and the password, or ask for a new link."],
  ["auth.missing_scope", "Use a token that may do more than read."],
  ["auth.principal_inactive", "Ask an owner of the workspace: this member was suspended or removed."],
  ["auth.required", "Sign in, or send a token."],
  ["auth.token_ended", "Make a new token."],
  ["data.append_only", "Add a new record: one of this collection is never changed."],
  ["data.conflict", "Choose another value for each field in `fields`."],
  ["data.in_use", "Move or delete the records of that collection first."],
  ["data.locked", "First take the record out of the state that locks it."],
  ["data.not_found", "Check the ID, and whether you may see the record."],
  ["data.page_mark_invalid", "Begin again with the first page."],
  ["data.query_too_large", "Ask for less at once."],
  ["data.query_too_slow", "Ask for less at once, or add a condition that leaves fewer records."],
  ["data.version_conflict", "Read the record again, and send your change with the version that it has now."],
  ["data.version_required", "Read the record, and send its version with your change."],
  ["decimal.rounding_needed", "Send the number with fewer decimal places."],
  ["input.invalid", "Correct what `faults` or the message names, and send it again."],
  ["limit.exceeded", "Wait a moment, and send it again."],
  ["migration.release_too_old", "Do it on a server of the newer release, or wait until all of them have it."],
  ["migration.unknown_state", "Do it on a server of the newer release, or wait until all of them have it."],
  ["money.currency_mismatch", "Use the same currency for all amounts."],
  ["request.in_progress", "Wait a moment, and send it again with the same repeat key."],
  ["request.invalid", "Correct what the message names, and send it again."],
  ["request.key_reused", "Send a new request with a new repeat key."],
  [
    "request.replay_unavailable",
    "It was done before. Look at what it made, and replace the secret if you do not have it.",
  ],
  ["request.too_large", "Send less at once."],
  ["request.too_slow", "Send it again."],
  ["request.unknown_address", "Look up the address in the description of the app."],
  ["request.wrong_method", "Use a method that the header `Allow` names."],
  ["settings.not_set_up", "Ask whoever runs the app to set this up."],
  ["state.not_allowed", "Read the record again: it is in another state."],
  ["system.busy", "Wait a moment, and send it again. If it had a repeat key, use the same one."],
  [
    "system.outcome_unknown",
    "If it had a repeat key, send it again with the same one. Without one, look first whether it was saved: a second time could save it twice.",
  ],
  ["system.unexpected", byNumber],
  ["workspace.not_found", "Check the name of the workspace, and whether you belong to it."],
  ["workspace.unavailable", "Wait a moment, and send it again. If it had a repeat key, use the same one."],
]);

/** Nothing for a code that is not of the framework, and for one whose message says all, such as `action.refused`. */
export const fixOf = (code: string): string | undefined => fixes.get(code);

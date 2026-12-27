# RFC 23: Running an action

Status: accepted

Stories: S-051.1 to S-051.5. Also S-025.3 for the records that somebody names

Decisions used: BEH-01, BEH-06, BEH-19, CON-07, CON-16, DAT-07, FND-05, FND-12, FND-20

Decisions added or changed: none. It replaces the path in RFC 3, and changes RFC 14, 16 and 22, as listed under "Changes to other RFCs"

## Summary

`runAction` takes a request from any side, such as REST, a job or the command line, and runs one action to its end or not at all. Whoever asks hears nothing about a record that they may not read, because each record that they name is looked up with their rights before any code of a hook runs. All that is saved is saved in one transaction, with the repeat key in it.

## Example

The app has the action `ticket.reply` of RFC 14. A plugin wants no reply while a ticket is under legal hold, and says so in its code:

```ts
import { defineHook, refuse } from "@scope/sdk";

export const noReply = defineHook("legal.no-reply", {
  on: "ticket.reply",
  at: "before",
  async run(ctx, { input }) {
    const held = await ctx.data("legal.hold").exists({ ticket: input.ticket });
    if (held) refuse("This ticket is under legal hold.");
  },
});
```

- Ana replies to a ticket that she may read: `action.refused`, with `legal.no-reply` and the message. Nothing is saved.
- Tom may not read the ticket: `data.not_found`, as for an ID that nobody has. The hook did not run.
- Without the hold, the connection breaks after Ana sent her reply. She sends it again with the same key, and gets the answer of the first.

## Rules

### Who bears the rights

1. Code runs with one or more **bearers**: principals of RFC 22. Something is allowed only if each bearer may do it by itself. Their grants are never added up.
2. The code of an action has the bearers of whoever asked for it. If its definition has `runsAs`, it has that system role alone.
3. A hook of a plugin has the plugin's system role alone (RFC 22 rules 17 and 20). A before or inside hook of the app belongs to the action that it is on: it has the bearers of this action, and what it writes, calls and emits has to stand in the definition of the action. A change hook of the app has the bearers of the outermost action, or with `runsAs` that system role alone. What it may write, it says itself (rule 52).
4. The service of a provider, called with `ctx.use`, has the bearers of the caller and the system role of its own plugin. Rule 53 says what it may do. So a plugin gets nothing through another one that it may not have itself.
5. `ctx.run` needs the right to the called action for each bearer of the caller. Without it, the whole action fails with `access.denied`, which names the called action.
6. In code with declared `writes`, also in a change hook of the app, the right to the action takes the place of the grant to create, change or delete those records (BEH-19). Nothing else is left out: each bearer still has to be allowed to read a record that is changed or deleted, and every restriction holds, before and after. The conditions of the grant for the action hold for its target, with the rights of whoever asked, also with `runsAs`. Step 9 tests `where` on the locked target, after the right to read it: `access.denied`. Step 11 tests `check` on its final state, or `where` again if there is none. If that fails, it is `access.denied` as well, and nothing is saved. The restrictions on the action are tested at both places: `access.restricted`. If the action deleted the target, only step 9 counts.

### The order

7. `runAction` does this, and the first that fails is the answer:

   | Step       | What happens                                                                                                                                                                                                                                | If it fails                                                                          |
   | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
   | 1. Find    | The form of the key (rule 35). The action, by an own entry of the catalog. An action of a global collection only in the system workspace                                                                                                    | `request.invalid`, `action.unknown`                                                  |
   | 2. Right   | For the scope `read` of a token: `auth.missing_scope` (RFC 39 rule 27). `ruleOf` for the action, for each bearer. An action of the author `core` also asks who it is and for a fresh proof (RFC 38 rules 12 and 13, RFC 39 rules 28 and 29) | `access.person_only`, `auth.missing_scope`, `access.denied`, `auth.step_up_required` |
   | 3. Input   | `checkInput` (RFC 14)                                                                                                                                                                                                                       | `input.invalid`                                                                      |
   | 4. Key     | Look for a saved answer                                                                                                                                                                                                                     | `request.key_reused`, or the saved answer                                            |
   | 5. Names   | Look up each record that the input names                                                                                                                                                                                                    | `data.not_found`                                                                     |
   | 6. Before  | Before hooks                                                                                                                                                                                                                                | `action.refused`, `action.hook_failed`                                               |
   | 7. Risk    | `riskOf` with the input that came out of step 6                                                                                                                                                                                             | `action.forbidden`, `approval.not_available`                                         |
   | 8. Open    | Begin the transaction, save the key, read the roles of the caller again, repeat step 2                                                                                                                                                      | `request.in_progress`, `request.key_reused`, `access.denied`                         |
   | 9. Load    | Lock named records (RFC 24 rule 1), test rights and versions                                                                                                                                                                                | The order of S-049                                                                   |
   | 10. Run    | The code, then inside hooks, then change hooks                                                                                                                                                                                              | Their codes                                                                          |
   | 11. End    | Test the final state, save history, events, jobs and the answer                                                                                                                                                                             | `access.denied`, `access.restricted`, `allocation.taken`                             |
   | 12. Answer | Cut to what the caller may read                                                                                                                                                                                                             |                                                                                      |

8. No code of a hook or an action runs before step 6. A time measured from outside then tells no more than the answer.
9. Once step 8 began, the action goes on to its end, also when the connection of the caller breaks. For an action of rule 57, it is step 9.
10. Steps 5 to 11 have 5 seconds together, tries after a collision included. Then the action fails with `action.too_slow`, and nothing is saved. If it was waiting for a thing that others are taking, it is `system.busy` (RFC 40 rule 25).

### Records that the caller names

11. A record is named by each ID in the input: the target, an ID of another field, and each entry of a list, of `add` and of `remove` (RFC 14 rules 69 to 71). For `restore`, the target is looked up among deleted records.
12. All of them are read with the rule for reading of each bearer, one query for each collection, and one more for the fields with `asRole` (rule 13). If one is missing, hidden or deleted, the answer is `data.not_found`. It names the input field, and is the same for each of these reasons.
13. An ID field of an action with `runsAs` may say `asRole: true`. Then this record is looked up with the system role instead. The catalog shows it. On any other action it gives `action.invalid_definition`.
14. For a called action, the same is done with the bearers of the caller, before any hook of that action.
15. Step 9 tests all of it again on the locked records. A record that was hidden in between gives `data.not_found`.

### Hooks

16. A hook has an ID, `<key>.<word>`, for the app `app.<word>`; `on`, the name of an action; `at`, `before` or `inside`; and `run`. A change hook has `on`, a collection, a dot and a field, and `at: "change"`. A word is lowercase letters, digits and hyphens.
17. A hook may have `before` and `after`, each a list of IDs of hooks. A before hook may have `optional: true`. An unknown entry, a wrong form or an ID that stands twice gives `action.invalid_hook`, with all others in one run. An ID in `before` or `after` whose key is that of a plugin that is not enabled is no mistake. If the key is `app` or that of an enabled plugin, the hook has to be there, for the same action or field and at the same place. Otherwise the order that somebody wrote down would not hold, and nobody would notice. An action or a field in `on` that the app does not have is one, such as `ticket.repyl`: the hook would never run, and nobody would notice. So is an action of the author `core` (RFC 38 rule 11). Only if `on` begins with the key of a plugin that is not enabled, the hook rests, and the report of the start names it. `runsAs` of a change hook of the app names a role of `access/`, as in RFC 22 rule 21: `access.invalid_rule`. The start and the check find all of this, as they do for actions.
18. Hooks for one action and place run one after another. The next is always the first by ID, with `<`, among those that wait for no other. A circle gives `action.invalid_hook`, which names it.
19. A hook of the app is an export of a file in any folder with code, usually in `hooks/` (RFC 20 rules 11 to 17). A plugin lists the IDs of its hooks in the manifest under `hooks`, with `on`, `at`, `optional: true` where the code has it, and what rule 52 names, and the comparison of RFC 20 rule 21 holds for them. So whoever reads the manifest learns that this protection may be passed over.
20. A before hook may read, and call `ctx.use`. Writing, `ctx.run` and `ctx.emit` throw there. It gets a copy of the input and may return `{ input }`. If any hook returns something else, such as `false` or an object with another entry, the hook failed: whoever writes `return false` means to refuse, and `refuse` does that. An inside hook and a change hook return nothing.
21. The input that it returns is checked at once by `checkInput`. If it is invalid, or has another target or another version, the hook failed. An ID that it brought in is looked up with the bearers of the hook, now and again in step 9. If they may not read it, the hook failed too. In step 9 that ends the action, also for an `optional` hook.
22. An inside hook runs after the code of its action, and gets the target, the input and the output. A change hook gets the record before and after, runs for every way in which the field changed, and runs after all inside hooks of the outermost action (rule 51). If its code reads a field by name that one of its bearers may not read, that throws `access.field_denied`, and counts as a failure of `ctx`: by rule 29 the action fails with it, also when the hook caught it. So a hook never takes "hidden" for "empty" and lets something through.

    A hook gets only what its own bearers may read. The output is cut for them as in rule 43, and the record before and after has only the fields that they may read: the record before is judged as it was before, and the record after as it is after. Otherwise a plugin that reads only the tickets of Blue would get what a ticket held in Red, when it moves to Blue. If they may not read the record at all, only its ID is there. A secret is never there.
23. `refuse(message)` is imported from the SDK, one function for hooks, actions, routes, rules around routes and `load`. It throws an error of its own kind, and nothing else: whichever hook, action, route, rule or `load` ends with this error has refused, and the request in which that happens. No context of the moment decides it (RFC 30 rule 4), so a refusal can never reach another request by the way in which it was made. A hook that refuses ends the action with `action.refused`. The message is a text of 1 to 200 characters. It goes to the caller, with the ID of the hook. **A piece of code that catches a `refuse` of its own, or of a helper or a service that it called, has decided otherwise,** and goes on. If nobody waited for it, the action does not go on (RFC 11 rule 52). With a message of another length, the hook failed. If the code of an action refuses, the caller gets `action.refused` with the message and the name of the action whose code refused, also if another one called it, and nothing is saved. If a called action or one of its hooks refuses, the whole action does, also when the code that called it, with `ctx.run` or as a step such as `data.invoice.pay(id)`, catches the error: rule 29 holds for all that fails in `ctx`. In a route without `writes`, in a rule and in `load`, the caller gets `action.refused` with the message and no name, because there is no hook and no action. In the test of a helper, it is an error like any other, with the code `action.refused` and the message. The message is shown as it is, so it must not hold what the person may not read.
24. A hook that throws, or takes too long, gives `action.hook_failed`, with its ID. The limits are 2 seconds for each before hook, 250 milliseconds for each inside and change hook, and 1 second for all of these together. A before hook with `optional: true` is then passed over instead, and the report says so. If it refuses (rule 23), that counts, as for any other. But a hook that is there to refuse something must not be `optional`: when it fails, nobody has refused.

    For a before hook, an error of `ctx` is an error of the hook, also in a called action, such as a right that its role does not have. Two things cannot be passed over inside the transaction: an error of the database, for which rule 29 holds, and a call of `ctx` that still runs when the time is over. That gives `action.hook_failed`.
25. An error of RFC 16 rule 18 is no fault of a hook. It leads to another try.

### The transaction

26. Steps 8 to 11 run in one `transaction` (RFC 16). After a collision they run again, 3 times at most. Then the answer is `system.busy`.
27. Every try has the same `ctx.now`, and `ctx.newId()` gives the same IDs in the same order. Steps 1 to 7 are not repeated. Rule 64 says what an action of rule 57 repeats.
28. The roles of the caller are read in each try. So a right that ended before a second try no longer counts.
29. If anything of `ctx` failed in the transaction, the whole action fails with the first such error, also when the code caught it. For before hooks, rule 24 says what counts.

    If the error comes from a part whose bearers are not those of the caller, such as a hook of a plugin or an action with `runsAs`, the caller gets its code, and the name of the hook or action. Everything else that the error names is left out: a field, a state, a version, a collection. The report has it.
30. Code that writes, calls or emits what its definition does not name fails with `action.undeclared`, which names the action or hook and what is missing.
31. When the code of an action or a hook has ended, its `ctx` is closed, and nothing that is used later has an effect. If a call of `ctx` still runs at that moment, the action fails with `action.failed`. Otherwise a forgotten `await` would lose a change without a word. That call never settles. Neither does each later one that gives a promise. A later use that gives none does not throw: `ctx.emit` does nothing, and everything else, such as `ctx.data(…)`, `ctx.use(…)`, `ctx.now` and `ctx.newId()`, answers as before. The report has each of these late uses. An error there would reach nobody who waits, and would only fill the log (RFC 11 rule 48). Only `refuse` throws as always, like any error in a function that nobody waits for.
32. A called action runs in the same transaction, with steps 1 to 3, 5 to 7, 9, 10 and 12 for itself. Its answer is cut for the code that called it. The outermost action is level 1. Level 9 gives `action.too_deep`. A change hook that sets off another one is one level deeper.
33. If a try is repeated, a before hook of a called action does not run again when its input and its bearers are the same as in the try before. With other bearers, it could be given what it may not see.
34. An error of the code itself gives `action.failed` with a number. That is also so if `ctx` or `data` gives `input.invalid` or `data.query_too_large` for what the code itself asked, such as a field that the collection does not have or a list that is too long: the caller did not send that. The report has the code, the fields and the place in the code. The report has the same number and the text of the error. The caller gets no text. `action.hook_failed`, `action.undeclared` and `action.too_deep` have such a number too.

### One transaction for the whole action

57. **An action runs in one transaction, the one that saves it,** if all of this holds: it is the outermost one, it has no before hook, it is not the action of a route or a job, and its author is not `core`. Steps 2 to 11 then run in this transaction. For every other action, steps 2 to 7 are asked in a transaction that only reads, or in several, before step 8.

    What is asked before there is an action stays where it is, in transactions of its own that only read: who comes with this sign-in or token, and whether somebody who is signed in belongs to the workspace (RFC 36 rule 12). They have ended before this one begins. So whoever is no member never gets a transaction that could write.
58. The steps have the same order either way, and each refusal is the same. What step 2 refuses without the database, such as the scope of a token, is refused before the transaction begins.
59. Before step 9, such a transaction locks nothing, and writes nothing but the row of a repeat key. What fails by then undoes it.
60. Step 5 comes before the first lock here too. So nobody waits for a record that they may not see, and nobody holds one up for those who may.
61. Step 9 has two parts: whether the bearers may read each named record (rule 15), and the conditions and restrictions of the right to the action on its target (rule 6). If neither the action nor one that it calls changes or deletes a collection of a named record (RFC 24 rule 1), there is nothing to lock, and what step 5 found in the same try takes the place of the first part. **The second part is always done.** If there is something to lock, both are done after the wait, also if nothing was locked in the end because the version is another one.
62. With a repeat key, the key is saved right after step 3, in place of steps 4 and 8. That can take 2 seconds, so the roles of the caller are read once more after it, and step 2 is repeated. If the key is there or busy, the transaction ends, and rules 39 to 41 hold as always. Without a key, the roles are read once in each try.
63. The 5 seconds of rule 10 begin when the transaction is asked for, so the wait for a connection counts.
64. After a collision, steps 2 and 5 run again as well, in the new transaction, and nothing that they found before counts. Steps 3 and 7 do not run again: neither the check of the input nor the function for the risk runs twice.
65. Right before step 9 of the first try, it is looked at once whether the caller has left. If so, the action ends there, and nothing is saved, not even the key. A later try goes on without them.
66. If the database takes no changes, so that this transaction cannot begin, the action goes the way of every other one from step 2 on. So whoever has no right, names a hidden record or repeats a request hears what they hear today, and everybody else hears `workspace.unavailable` at step 8.

### Repeat keys

35. A key is a text of 1 to 190 characters. It counts for one workspace, one caller and one action, for 24 hours, or for a job as long as the job is kept. Two keys that differ only in capitals are two keys. A wrong one gives `request.invalid`.
36. A request says once who asks: the `asker`. The bearers, the caller of rule 35 and the name in the history all come from it, so they cannot contradict each other. The caller is the kind, a colon and the SHA-256 of the plain form of the asker. So a person in the browser, each token, and each agent for each person and chain are callers of their own (S-043.4). A job uses its own ID as the key.
37. The key is saved in the transaction of the action, with the hash of the input and later the answer. A secret that `secretOutput` names is not kept with it (RFC 39 rule 31): a repeat gives `request.replay_unavailable`. So a failed action leaves none.
38. The hash is made as in RFC 13 rule 31 from the values and the version that came in, before any hook.
39. Step 8 first deletes a row older than 24 hours, but never for a request whose `cause` is `job`, in the same transaction and with the same wait, so `claim` does not find it. If somebody else is saving the same key, step 8 waits for up to 2 seconds. If that one was saved, its answer is given. If it failed, this one goes on. After 2 seconds, the answer is `request.in_progress`.
40. If a request with a key fails at step 5 or any later one, the key is looked at once more, with the same wait, before the caller hears of it. So nobody reads "refused" about a reply that has just been saved by their first request. The two answers that come from the key itself, `request.in_progress` and `request.key_reused`, are told at once, without a second look. After `database.outcome_unknown`, it is looked at in the same way, within the time that is left. If the answer is there, it is given. If not, or without a key, the answer is `system.outcome_unknown` (S-052.1).

    The key is also looked at before a limit refuses a request to a route ([RFC 60](./0060-around.md), "Limits").
41. A saved answer is given only after steps 1 to 3, and is cut by rule 43 with the rights of now. A state in it stays as it was then.

    The answer of a route (RFC 58) is kept as the route gave it, with its status and its headers, before a rule around the route adds anything (RFC 60). At a repeat, that rule runs again. Nobody knows which record a part of it is about, so it cannot be cut. It is given again as a whole, if the caller may still read each record that the request names. Otherwise, a repeat gives `request.replay_unavailable`. It gives that too if the answer set a cookie or is too large: neither is kept. Too large is more than 1 MB (1,048,576 bytes) of what would be saved, which is the status, the headers and the body as one JSON text in UTF-8.

### The answer

42. The output has exactly the fields of `output`. A further field, a missing one and one with a wrong form each give `action.failed`, before anything is saved.
43. The answer is cut with the rights that the caller has at the end:
    - If they may not read the target any more, the output is left out as a whole, and `hidden` is true. If the action itself deleted the target, its ID stays in the output.
    - An ID of a record that they may not read is left out, and so is a state whose field they may not read. `hidden` is then true too.
44. A `forbidden` action never runs. Until the design of holding actions is there (S-036), an agent can only read: if the asker is an agent, every action gives `approval.not_available`, whatever its risk (S-031). If the `cause` is `command`, a `risky` one gives the same. Both hold also when another action calls it. For everybody else, a `risky` action runs like one that is `low`.

### Dry run

45. A dry run does steps 1 to 11, ends the transaction without saving, and gives what would have been saved. It uses no key, and does not look for one.
46. It gives the changes, each with collection, ID, version and the old and new values, and the events and jobs that would follow, each with its name and its record.
47. Each of these, and the output, is cut as in rule 43, field by field. For a record that was there before, the caller also needs the right to read it as it was before, with the rights that they had before. Otherwise a dry run of "take this ticket" would show a ticket that nobody gave them. An event or a job that is about no record, or about one that the caller may not read, is left out.
    `more` says that there may be more. It goes by what the action states and by the rights of the caller, never by the data: it is the same for each dry run of this action by this person. It is false only if they may read every field of every record in all that could be touched, with a grant without a condition and without a restriction. That is what stands under `writes` of the action, of the actions that it calls and of the hooks on all of these (rule 52), change hooks on fields that they may write included, what `cascade` and `unlink` reach, and the target if the action changes it. It is also true if an event or a job may follow that is about no record.
48. The answer always says `outside: "not tried"`.

### Actions of the model, and the database

49. An action of the model, such as `ticket.create`, `ticket.update` or a transition, has no code in `run`. In step 10, `actions` itself calls `create`, `update` and `add`, or `move` of `data`, with the input. It has the rights of rule 2. `delete` and `restore` come with RFC 25. Until that is built, step 1 gives `action.unknown` for them.
50. `actions` never reaches the database by itself. The transaction, the row of the key, the saved answer and all that is read before step 8 come from `data` (RFC 24 rules 51 to 54).

### More on hooks

51. Change hooks run in rounds. The first compares each record with what it was at the beginning of the outermost action, each later one with what it was when the round before began. A hook runs once in a round for a record whose field has another value. For a new or deleted record, that is each field with a value. So a status that goes from open to waiting to closed sets it off once, and one that is open again at the end does not. A round takes the records in the order in which they were first changed, then their fields by name, with `<`, then the hooks in the order of rule 18. What its hooks change is for the next round, which is one level deeper (rule 32). Without a change, there is none.
52. An inside hook of a plugin, and each change hook, says under `writes`, `calls` and `emits` what it does, in the form of an action (RFC 14). Without a list it does none of that. For a plugin that gives no right: its system role needs the grants all the same. If the role has no grant at all that could allow an entry, the start gives `action.invalid_hook`: for a field in `writes` one to create or update that covers this field, for a whole collection one to create, update or delete, and for `calls` the right to the action. Such a hook would fail each time. A before hook, and an inside hook of the app, cannot have these lists.
53. In an action or a hook, the context of a service has `data`. What it does there counts as done by the code that called it: from a before hook it can only read, and otherwise only write what that code states. The rights are those of rule 4. Rule 6 replaces the grant only for the bearers of the action. The system role of the service's own plugin needs a grant of its own for each write, whatever the action states. Where no action runs, such as in `start`, each use of `data` throws a `TypeError`.
54. The input that code gets, of an action and in the call of a hook, knows the names of its action. Reading another one throws a `TypeError`, which names it: a misspelled `input.emial` would otherwise be `undefined`, and a refusal that depends on it would never come. A field that was left out is `undefined` as before. What a language reads by itself, such as `then`, `toJSON`, `toString`, `valueOf` and symbols, does not throw. Copying with `...`, `structuredClone` and `JSON.stringify` work as with any object. `ctx.run` and `ctx.data` take this input as it is, whole or in parts, like a plain object. The records before and after that a change hook gets behave in the same way for the names of their collection.

### What an error says

55. A failure has `code`, `message` and, where the caller can do something, `fix` (DEV-01). `fix` is a sentence for this code from one table in `contracts`, `fixOf(code)`, whoever gives the failure. It never holds a value, a name of a record or something that only this request knows: that stands in `message`, `fields`, `faults` and `current`. For a code that is not in the table, such as one of a plugin, and for `action.refused`, whose message says all, there is none. A mistake of the code or of the server says that the operator can find it by `request`.
56. `ActionFailure`, `ActionAnswer`, `DryRunAnswer`, `Asker`, `Page` and `Totals` stand in `contracts`, because a plugin that is an edge gets them (RFC 36). `actions`, `access` and `data` export those that they had, so nobody who uses them changes an import.

## Tables and types

One table of RFC 17's form, in the database of the workspace. On PostgreSQL:

```sql
CREATE TABLE "sys_request_key" (
  "workspace_id" uuid                       NOT NULL,
  "caller"       varchar(190) COLLATE "C"   NOT NULL,
  "action"       varchar(190) COLLATE "C"   NOT NULL,
  "key"          varchar(190) COLLATE "C"   NOT NULL,
  "input_hash"   varchar(71)  COLLATE "C"   NOT NULL,
  "answer"       jsonb,
  "form"         bigint                     NOT NULL, -- RFC 24 rule 58
  "saved_at"     timestamptz(3)             NOT NULL,
  PRIMARY KEY ("workspace_id", "caller", "action", "key")
);
CREATE INDEX "sys_ix_sys_request_key_ed01d32da5" ON "sys_request_key" ("workspace_id", "saved_at");
```

A row older than 24 hours counts as absent, except for a job (rule 39). A job removes old rows. It leaves each one whose key is the ID of a job that is still kept: the row of a job goes when the job goes. Otherwise a job that waited for ten days, or that somebody starts again by hand, could run twice (S-035.2).

In `contracts`, and passed on by `sdk`:

```ts
export interface ActionContext {
  readonly now: string; // a datetime of RFC 14 rule 45
  readonly workspace: string; // RFC 35 rule 49
  linkTo(path: `/${string}`): string; // RFC 35 rule 52
  readonly asker: Asker; // rule 36: who asks, also when the code runs as a role
  readonly settings: Settings;
  readonly data: Data; // RFC 46
  use: PluginContext["use"];
  newId(): string;
  run(action: string, input: unknown): Promise<Readonly<Record<string, unknown>>>;
  emit(event: string, record: string): void; // RFC 24 rule 55
  // `round` and `divide`: RFC 34
}
export type HookDefinition = {
  readonly id: string;
  readonly before?: readonly string[];
  readonly after?: readonly string[];
} & (
  | {
      readonly on: string;
      readonly at: "before";
      readonly optional?: boolean;
      run(ctx: BeforeContext, call: BeforeCall): Promise<{ readonly input: unknown } | void>;
    }
  | (HookEffects & {
      readonly on: string;
      readonly at: "inside";
      run(ctx: ActionContext, call: InsideCall): Promise<void>;
    })
  | (HookEffects & {
      readonly on: string;
      readonly at: "change";
      readonly runsAs?: string; // only in the app: rule 3
      run(ctx: ActionContext, call: ChangeCall): Promise<void>;
    })
);
export interface HookEffects {
  readonly writes?: readonly string[]; // rule 52
  readonly calls?: readonly string[];
  readonly emits?: readonly string[];
  readonly rounds?: Readonly<Record<string, Rounding>>; // RFC 34
}
export type BeforeContext = Pick<ActionContext, "now" | "settings" | "use"> & { readonly data: ReadData };
export interface BeforeCall {
  readonly input: Readonly<Record<string, unknown>>;
}
export interface InsideCall extends BeforeCall {
  readonly target?: { readonly id: string };
  readonly output: Readonly<Record<string, unknown>>;
}
export interface ChangeCall {
  readonly id: string;
  readonly before?: Readonly<Record<string, unknown>>; // absent for a new record
  readonly after?: Readonly<Record<string, unknown>>; // absent for a deleted one
}
```

In `access`, because `data` writes it into the history:

```ts
export type Asker =
  | { readonly kind: "member"; readonly member: string }
  | { readonly kind: "token"; readonly token: string; readonly member: string; readonly scope: "everything" | "read" } // RFC 39 rule 10
  | { readonly kind: "agent"; readonly agents: readonly string[]; readonly member: string } // the first to the last
  | { readonly kind: "service"; readonly service: string; readonly token?: string } // the ID of the token; absent only with the cause `command`
  | { readonly kind: "system"; readonly role: string };
```

In `actions`:

```ts
export interface PluginRun {
  readonly workspaceId: string;
  readonly bearers: readonly Principal[]; // rule 4
  readonly data: Data; // rule 53
}
export interface ActionRequest {
  readonly request: string; // the number of RFC 30 rule 1, from whoever begins the request
  readonly workspaceId: string;
  readonly asker: Asker; // rule 36
  readonly action: string;
  readonly input: unknown;
  readonly key?: string;
  readonly cause: "request" | "job" | "import" | "command";
}
export type ActionAnswer =
  | {
      readonly ok: true;
      readonly output: Readonly<Record<string, unknown>>;
      readonly hidden: boolean;
      readonly repeated: boolean;
    }
  | ActionFailure;
export interface ActionFailure {
  readonly ok: false;
  readonly code: string;
  readonly message: string;
  readonly fix?: string; // what the caller can do: rule 55
  readonly fields?: readonly string[]; // of the caller's own input
  readonly faults?: readonly { readonly field: string; readonly expected: string }[]; // with `input.invalid`, never the value
  readonly more?: true; // there are more than the 20 in `faults`
  readonly current?: { readonly version: number; readonly changed: readonly string[] }; // with `data.version_conflict` of the target: RFC 24 rule 13
  readonly hook?: string;
  readonly action?: string;
  readonly request: string; // RFC 30 rule 3. For rule 34 it is the number there
}
export interface Runner {
  runAction(request: ActionRequest): Promise<ActionAnswer>;
  dryRun(request: Omit<ActionRequest, "key">): Promise<DryRunAnswer>;
  readonly hookRounds: readonly HookRounds[]; // RFC 34 rule 19
}
export function makeRunner(options: {
  readonly actions: Actions;
  readonly model: Model; // RFC 13, that of the catalog: for the field of a change hook (rule 17)
  readonly plugins: readonly string[]; // the keys of those that are enabled: only the hooks on others rest (rule 17)
  readonly run: ReadonlyMap<string, ActionDefinition["run"]>; // RFC 20 rule 26
  readonly hooks: readonly { readonly owner: string; readonly hook: unknown }[];
  readonly access: Access;
  readonly data: RecordStore; // RFC 24
  readonly principalsOf: (at: At, asker: Asker) => Promise<readonly Principal[]>; // rules 1 and 28
  readonly contextOf: (plugin: string, run: PluginRun) => PluginContext; // a new one for each call (RFC 10 rule 45)
  readonly report: (entry: ActionReport) => void;
  readonly now?: () => Date; // RFC 33, for tests
  readonly newIds?: (workspaceId: string) => () => string; // called once for each request
}):
  | {
      readonly ok: true;
      readonly runner: Runner;
      readonly resting: readonly { readonly id: string; readonly on: string }[];
    }
  | { readonly ok: false; readonly problems: readonly HookProblem[] };
```

`DryRunAnswer` is `ActionFailure`, or `changes`, `follows`, `more` and `outside` of rules 46 to 48. `At` is the place in the database where something runs: `data` gives it, and `actions` only passes it on. `ActionReport` has the action, the hook, the number and the error, and never a value of the input. `HookProblem` has the form of `ActionProblem` (RFC 14).

```
packages/core/contracts/src/actions/  define-hook.ts
packages/core/actions/src/run/
  make-runner.ts  run-action.ts  names.ts  hooks.ts  hook-order.ts  context.ts  repeat-key.ts  answer.ts  dry-run.ts
```

## Errors

| Code                     | When                                    | What the caller can do                                                                                                   |
| ------------------------ | --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `action.refused`         | Rule 23                                 | Read the message of the hook or action                                                                                   |
| `action.hook_failed`     | Rules 21 and 24                         | Tell the operator, who finds the reason in the report                                                                    |
| `action.failed`          | Rules 31, 34 and 42, and RFC 11 rule 52 | Tell the operator the number                                                                                             |
| `action.undeclared`      | Rule 30                                 | For the developer: add it to the definition                                                                              |
| `action.too_deep`        | Rule 32                                 | For the developer: find the circle                                                                                       |
| `action.forbidden`       | Rule 44                                 | Nothing                                                                                                                  |
| `approval.not_available` | Rule 44                                 | An agent cannot change anything yet, also with a small change: its person does it. On the command line: do it in the app |
| `request.invalid`        | Rule 35                                 | Send a key of 1 to 190 characters                                                                                        |
| `action.invalid_hook`    | Rules 17, 18 and 52, at the start       | For the developer: correct the hook                                                                                      |
| `request.key_reused`     | Rule 7                                  | Take a new key for a new request                                                                                         |
| `request.in_progress`    | Rule 39                                 | Ask again with the same key                                                                                              |
| `action.too_slow`        | Rule 10                                 | Make the action do less at once, or do part of it later                                                                  |
| `system.busy`            | Rule 26                                 | Ask again with the same key                                                                                              |

`decimal.rounding_needed` and `money.currency_mismatch` from code reach the caller as they are (RFC 34 rule 24). So does `settings.not_set_up` (RFC 10 rule 47), with the message of that rule, which names the plugin and the setting: somebody can set it up.

For `database.unavailable`, `runAction` gives `workspace.unavailable`, for `database.busy` it gives `system.busy`, and for `database.outcome_unknown` it gives `system.outcome_unknown` (S-043.2, S-052). The report has the code of the database.

## Security and tenancy

- **Nobody learns of a hidden record:** neither by an answer, a hook's message, nor a dry run (rules 8, 12, 14 and 47).
- **An error tells no more than an answer** (rule 29). A plugin or a role may read more than the person who asked.
- **Rights are never added up** (rules 1 to 5). An agent counts as in RFC 22 rule 31, together with its person and every agent before it. That holds for each bearer.
- **The workspace** comes from the request alone. No input, hook or plugin can change it, because `ctx` has no way to say one.
- **A right that ends** counts from the next try, the next called action and the next job. What was checked in the try that is saved counts.
- **A member or token without the right** gets a transaction that could write, until step 2 has refused them (rule 57). Only code of the framework runs in it by then, and it locks and writes nothing (rule 59). Before, the database itself would have refused a write at this place. It takes one connection for as long as the transaction before it did, so nobody can hold up more with it.
- **A repeat with other rights** gets no more than those rights allow (rule 41). A token never gets the answer of its owner's browser (rule 36).
- **What cannot be prevented:** a hook may put a value into its message. Code may call another system by itself, also in a dry run (FND-05). A hook that never gives back control stops the process.
- **A hook that ran out of time** goes on running, because nothing can stop it. Its `ctx` is closed, so it changes nothing any more.
- **Still open, with little harm:** a repeated answer may hold a text that the caller may not read any more. An action with `runsAs` that takes an ID as plain `text` passes over rule 12.
- **A crash at any moment:** all of it is saved, with its key, or nothing.

## Changes to other RFCs

- **RFC 3:** its section "The path" gives way to rule 7. Before hooks ran there ahead of the look at the record, so a refusal told of a hidden one.
- **RFC 10:** `PluginContext` has `data` (rule 53).
- **RFC 14:** an ID may have `asRole` (rule 13), and `settings` in the catalog holds it. `action.unknown` also answers for an action of a global collection in any other workspace.
- **RFC 16:** `Session` gets `claim` for the key (rule 70 there), because rule 28 there waits 3 seconds and then tries again. It inserts a row and waits up to 2 seconds for another one with the same key. It says `"new"`, `"there"` or `"busy"`. After the last two, the transaction can only end.
- **RFC 20:** the manifest may have `hooks`, and `hooks/` is a folder of the app.

## What we did not choose, and why

| Alternative                                                              | Why not                                                                                                                                                                                                                          |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Saving the key in a transaction of its own, first                        | A second request would be noticed at once. But a crash would leave a key without its work, and somebody would have to clean up (CON-07)                                                                                          |
| Leaving out step 5 where step 9 follows at once                          | One statement less. But whoever names a hidden record would lock it, and wait as long as somebody else changes it. The time would tell them that it is there                                                                     |
| Asking in the same transaction whether somebody belongs to the workspace | It would save as much again for people who are signed in. But the edge reads the address and the body before there is an action, so somebody who is no member would hear another refusal, and get a transaction that could write |
| Asking that without a transaction                                        | Two messages less. But the settings that make the result the same everywhere hold for a transaction (RFC 16 rule 42)                                                                                                             |
| Keeping the answer to "who asks" from the request before                 | Saves as much. But a role that was taken away would go on for a while                                                                                                                                                            |
| Before hooks inside the transaction                                      | A hook that asks another system would keep records locked for 2 seconds                                                                                                                                                          |
| One list of rights for a plugin and the person                           | A plugin with few rights would get through a person what it was never given, and the other way round                                                                                                                             |
| Ending an action when the connection breaks                              | It saves work. But the caller cannot know whether it happened, and S-051.1 wants it to go on                                                                                                                                     |
| Letting code go on after an error that it caught                         | On PostgreSQL the transaction is lost anyway (RFC 16 rule 16)                                                                                                                                                                    |
| Naming the hidden record in `data.not_found`                             | It would help with many IDs. It names the input field instead, which the caller wrote                                                                                                                                            |

## Left out

- How records are read, locked, changed and tested in steps 9 and 11, and what is kept of an event: RFC 24.
- Holding an action for a person's yes, and the rules for agents (S-036, S-063). What an agent sets off, such as a job after an event, has to count as the agent then.
- Many records at once, a delay, and work across several systems.
- Limits on requests (S-056), which stand before step 1, and signing in.
- An answer with a secret that is shown once (S-043.4): no output can hold one yet.
- Who is one caller behind a share link.

## How to test it

A small `data` in memory is enough for most of it. Rules 26 to 41 and 45 run on both databases.

| Rules              | Test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 to 6             | Ana, the plugin and a role each lack another right: each write fails, though another of them could do it. A provider reads for a plugin what only the provider may read: refused                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 57 to 66           | Each refusal of steps 2 to 9, with an action that has a before hook and with the same one without: the same answer, and nothing is saved. A hidden record that somebody else has locked, and one that nobody has: `data.not_found`, both at once. Until step 9, the statements that were sent lock nothing. A role that ends while the key is waited for. A key that is new, there, busy, and there with a record that is hidden by now. A collision: the function for the risk ran once. How many transactions and statements a change, a new record and a refusal send. A right to an action with a `where`, and one with a restriction, whose target the action does not change: `access.denied` and `access.restricted`. A record that gets another version and is hidden during the wait: `data.not_found`. Somebody who leaves while step 5 is asked, and one who leaves after step 9 began. A database that takes no changes: no right, a hidden record, a key whose answer is saved, and none of these. Somebody who is signed in and no member: no transaction that could write |
| 7                  | Each pair of steps that fail at once: the upper one is the answer. A global action from an ordinary workspace                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 8, 11 to 15        | A hidden, a deleted and an unknown ID, in each kind of field, in an action, a called one and a dry run: the same answer, and a hook that counts its calls says zero. The ticket is hidden between steps 5 and 9                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 16 to 19           | Generated orders of plugins: the same order of hooks. A circle, an absent neighbour, each wrong form. `on` with a wrong name, a field that was removed, and an action of a plugin that is not enabled                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 22                 | A ticket moves from Red to Blue, and the plugin reads only Blue: before is only the ID, after is all. The same the other way round                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 49                 | Each action of the model, with an action from code beside it that changes the same record: the same tests of rights, versions and history                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 51 to 53           | A status that changes twice, and one that comes back: one run and none. Two records and two fields: the same order each time. A change hook of the app on a field that an action of a plugin changes. A service that writes, called from each kind of hook. One whose role has no grant writes what the action states: refused                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 22, 29             | A plugin without `billingNotes` and a hook on `priority`: the notes are not there. Its hook fails on a ticket that Ana may not read: she gets the code, and no state, version or field                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 20 to 25           | A hook that returns `false`. A before hook that writes, changes the target, breaks the input, throws, waits 3 seconds; the same with `optional`. `refuse` inside a `try` (the action goes on), that of a called action inside a `try` (it does not), that of an optional hook (it counts), without `await` (it does not), and with 201 characters. An optional hook without the right to read, on an action itself and on a called one: both go on. A change hook for a field that a called action, another hook and an import change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 26 to 34           | Two actions that block each other: one time, the same IDs, one call of each before hook. A role that ends between two tries. An error that is caught. A call without `await`. Nine levels                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 35 to 41           | The same request twice at once, one after the other, after a failure, with another input, by another caller, after a lost right. The same agent for Ana and for Tom with one key: both run. The process is killed before and after saving. A key after 24 hours, with its old row still there: it runs anew. The same for a job: it does not run again. The first is saved while a hook refuses the second                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 42, 43             | The ticket is out of reach at the end. A further field in the output. A marked value in each hidden record: in no answer                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 45 to 48           | A dry run of each case above, and afterwards every table is as before. No hidden change, one and three: the same answer, also `more`. A system role gives Ana a ticket that she may not read: nothing of it, neither in the changes nor in the output                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 23, 31, 34, 42, 54 | `refuse` in an action, in a called one, and in a helper that works for two requests at once: only the one whose code ends with it is refused. `return { ok: false }` with no output. `create` with a field that is not there: the caller hears `action.failed`, and the report names the field. A function without `await` that uses `ctx` during the action, and after it, once something else was waited for, in each way that `ctx` has: the app goes on, and the report has it. The input handed on to another action and to `create`. A called action that refuses: the answer has its name. Each name of the input, one left out and one misspelled                                                                                                                                                                                                                                                                                                                                                                                                                                |

**Tried:** `claim`, as plain statements at READ COMMITTED on MariaDB 11.8 and PostgreSQL 16, with and without a row older than 24 hours. The same key waits, is `"new"` after the first one was undone, `"there"` after it was saved, and `"busy"` after 2 seconds. Another key, before or after it, and the workspaces before and after it do not wait. **Not tried:** the same on two servers of a Galera cluster, where a row that another server is saving does not make anybody wait. That comes before this part is built. Nothing else here was run.

## Changes

- 2026-12-25, rule 40: the key is looked at before a limit refuses too. Otherwise, whoever waits as long as a limit per day tells them to comes back when the key has ended, and the action runs a second time.
- 2026-12-25, rules 40 and 41: every failure from step 5 on looks at the key once more, because the first request can be saved at any moment until then. And what is kept of the answer of a route.
- 2026-12-23, rules 55 and 56, and `fix`: an error says how to fix it (DEV-01), also to a program. The types that an edge sees stand in `contracts`.
- 2026-12-23, by RFC 37: `faults`, `more` and `current` in a failure. `checkInput` knew what was expected, and `runAction` passed on only the names.
- 2026-12-23, by RFC 30: `ActionFailure` has `request` in place of `number`. The text of rule 34 never reaches the log.
- 2026-12-23, rules 35 and 39: the key of a job counts as long as the job is kept.
- 2026-12-23, by RFC 34: `ctx.round`, `ctx.divide`, `rounds` of a hook, and two codes that reach the caller.
- 2026-12-23, rule 6 says when the conditions of the grant for an action are tested, rule 12 that one input can have records for different readers, and `makeRunner` gets the model and the keys of the enabled plugins.
- 2026-12-23, by RFC 26: rule 40 also looks for the answer after `database.outcome_unknown`, and a service has no token on the command line.
- 2026-12-23, the index of `sys_request_key` has its name by RFC 17 rule 18.
- 2026-12-23, by RFC 30: `ActionRequest` has `request`, so the answer and every entry of the log have one number.
- 2026-12-23, `makeRunner` also gives the hooks that rest (rule 17), for the report of the start.
- 2026-12-23, rules 23, 31, 34, 42 and 54, and `asker`: what a trial with 138 mistakes of a newcomer showed. An action had no way to refuse with a sentence, a misspelled name went unnoticed, a mistake of the code was shown as one of the caller, and a forgotten `await` in a function of its own stopped the whole app.
- 2026-12-23, rules 17, 19, 20, 23, 31 and 54: a trial of hooks like a newcomer, and a review. An order that names a hook which is not there went unnoticed, `return false` refused nothing, and `ctx.data(…)` after the end would still have stopped the app.
- 2026-12-23, rule 52: a hook that its role could never let through is found at the start.
- 2026-12-23, rules 7, 17 and 37, `Asker`: who may run an action of the framework itself, and what a token may do (RFC 38 and 39).
- 2026-12-23, by RFC 40: `allocation.taken` in step 11, and rule 10.
- 2026-12-24, rule 33: the bearers have to be the same too.
- 2026-12-24, by RFC 59, rule 19: every folder with code takes every kind.
- 2026-12-25, by RFC 58, rule 23: a refusal that code catches does not refuse any more. To notice it, an imported function would have to guess whose code runs, and a helper that works for two requests at once would refuse the wrong one. `refuse` is imported, in place of the one in `call` and in `ctx`. Both types lose it.
- 2026-12-26, by RFC 35: `workspace` and `linkTo` in every `ctx`.
- 2026-12-26, rules 9, 27 and 57 to 66: an action without a before hook runs in one transaction. The one before it asked what this one asks again. With a token, that is a transaction less. For somebody who is signed in, the look at their membership keeps its own (#1598).
- 2026-12-26, rule 34: `data.query_too_large` too. The caller cannot ask for less where the code asks.

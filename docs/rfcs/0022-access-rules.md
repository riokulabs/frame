# RFC 22: Access rules

Status: accepted

Stories: S-025.1, S-025.4, and from S-025.2 and S-025.3 what one decision needs

Decisions used: AUT-01, AUT-02, AUT-05, AUT-06, AUT-08, AUT-17, FND-20, BEH-19, DEV-13, CON-16

Decisions added or changed: none. Where RFC 4 differs, this one counts.

## Summary

An app writes its rules in `access/`: roles with grants, restrictions, and attributes such as "my teams". `makeAccess` checks them all against the model and the catalog of actions. For a person and an action, `ruleOf` then gives one rule in the plain form of RFC 21. `data` puts it into every query, and `decide` answers with it for one record in memory.

This RFC reads no record. How the rule goes into a list, a change and the history is for the RFCs on finding and saving.

## Example

`access/support.ts`:

```ts
import { allow, defineAttribute, defineRestriction, defineRole, except, related } from "@scope/sdk";

export const teams = defineAttribute("teams", {
  from: "team",
  where: ({ record, principal }) => related(record, "seat.team").some((seat) => seat.member.eq(principal.member)),
});

export const agent = defineRole("agent", {
  grants: [
    allow("ticket.read", {
      where: ({ record, principal }) => record.team.in(principal.teams),
      fields: except("billingNotes"),
    }),
    allow("ticket.update", {
      where: ({ record, principal }) => record.team.in(principal.teams),
      fields: except("billingNotes"),
    }),
    allow("message.read", { where: ({ record }) => record.ticket.isReadable() }),
  ],
});

export const leadsOnly = defineRestriction("ticket.read", {
  must: ({ record, principal }) => record.confidential.eq(false).or(record.lead.eq(principal.member)),
  message: "Only the lead of a confidential ticket can see it",
});
```

A `seat` says which member is in which team. Ana lists messages. The rule that `ruleOf` gives for that reads, in words: "its ticket is there, the ticket's team is one in which Ana has a seat, and the ticket is not confidential or she leads it".

With `allow("message.read")` instead, checking the app warns: `agent` can read a `message` whose `ticket` it may not read.

Several rights with the same rule stand in one grant. A worker sees, changes and deletes their own times:

```ts
export const worker = defineRole("worker", {
  grants: [
    allow(["project.read", "time.create"]),
    allow(["time.read", "time.update", "time.delete"], {
      where: ({ record, principal }) => record.createdBy.eq(principal.member),
    }),
  ],
});
```

## Rules

### What an app writes

1. An attribute, a role or a restriction is an export of a file in any folder with code, usually in `access/`. RFC 20 rules 11 to 17 say how these files are loaded, and what an export that is something else gives. Only the app can bring one: a plugin that makes one does not start.

   Nothing is lost without a word: what `defineRole`, `defineRestriction` or `defineAttribute` makes and no file of these folders exports gives `access.invalid_rule` (RFC 20 rule 15). The fix says to export it or to take it out. It counts also when a shared file outside these folders made it. A shared file that offers a choice exports functions which make them.

   Where this or another RFC speaks of a role, a restriction or an attribute "in `access/`", it means every one that the app exports, wherever it stands.
2. The name of a role matches `^[a-z][a-z0-9-]*$`, that of an attribute `^[a-z][a-zA-Z0-9]*$`. Both have at most 40 characters. No name comes twice, and no attribute is called `member`. `owner` and `public` are no names for a role in `access/`: RFC 38 rule 9 says what `owner` is, and a later design gives `public` a meaning.
3. A grant names a right: `<collection>.read`, or an action of the catalog (RFC 14). There is no sign for "all". `core.state.read` (RFC 30 rule 42), `core.description.read` (RFC 37 rule 28), `core.role.list` (RFC 38 rule 24) and `core.token.list` (RFC 39 rule 30) are rights too, without fields or a condition. So are `core.role.give`, `core.role.take`, `core.token.create` and `core.token.stop`, because these actions have no target that a condition could look at.
4. A restriction names a right too. It has `must`, a condition, and `message`, a text of 1 to 200 characters.
5. An attribute stands for the records of the collection `from` for which `where` holds. Its condition may use `principal.member`, but no attribute.
6. A grant may have `where`, `check` and `fields`:

   | Right                                         | `where` is tested     | `check` is tested                             | `fields`       |
   | --------------------------------------------- | --------------------- | --------------------------------------------- | -------------- |
   | Reading                                       | On the record         | Not allowed                                   | May be read    |
   | `create`                                      | On the new record     | Not allowed                                   | May be given   |
   | `update`                                      | On the record before  | On the record after. Without one, as `where`  | May be changed |
   | `delete`                                      | On the record         | Not allowed                                   | Not allowed    |
   | A transition, or another action with a target | On the target, before | On the target, after. Without one, as `where` | Not allowed    |
   | An action without a target                    | Not allowed           | Not allowed                                   | Not allowed    |

7. For a restriction, `must` is tested before and after where the table has both, and otherwise as `where`. An action without a target can have none yet, because each comparison begins with a field of a record: it gives `access.invalid_rule`.
8. `fields` is a list of names, or `except` with names. `except`, and a grant without `fields`, cover the fields that the owner of the collection wrote, also those that a later release adds. They never cover a field that a plugin added to somebody else's collection: that one is named, as `csat_skip` (RFC 49 rule 8).
9. `id`, `version`, `createdAt`, `createdBy`, `updatedAt` and `updatedBy` can be read with each grant for reading, and nobody can give or change them.

### A condition as a function

10. `where`, `check` and `must` are functions. Each is called when the app is checked, once for each right of its grant (rule 42), and gives a condition of the kind `access` (RFC 21). It is not called for a request.
11. `record.team` stands for a field, `record.customer.region` for one behind a relation, `record.csat_skip` for one that a plugin added, `field(record, "my-key_skip")` for a name that cannot stand behind a dot, and `related(record, "task.ticket")` for the records that point to this one, with `some`, `every` and `none`.
12. A field has `eq`, `ne`, `in`, `notIn`, `lt`, `lte`, `gt`, `gte`, `contains`, `startsWith`, `isEmpty` and `isSet`, and a relation also `isReadable`. A `money` is compared with `{ amount, currency }`, and only with `lt`, `lte`, `gt`, `gte`, `isEmpty` and `isSet`. `record.fee.currency` has `eq`, `ne`, `in` and `notIn` (RFC 21 rules 32 to 36). The function of `contracts` that writes the condition knows no model, so `currency` looks to it like a field behind a relation. `access` has the model, and makes the one name `fee.currency` of it where `fee` is a `money`, also behind a relation. A condition has `and`, `or` and `not`. A field with one of these names is reached with `field`.
13. `principal.member` is the ID of the member. `principal.teams` is an attribute, and stands only in `in` and `notIn`, for `id` or a relation to the collection of the attribute.
14. `record.ticket.isReadable()` says that whoever asks may read this ticket. It stands for the whole rule of the ticket, with every restriction. For an agent, each side of rule 31 asks it for itself, in a grant and in a restriction alike. Rules that follow each other in a circle give `access.invalid_rule`. So does a restriction in which `isReadable()` stands turned around (RFC 38 rule 20), also through an attribute: it would show more to somebody who may read less.
15. Each condition that is made in the function is part of what it returns, exactly once. Otherwise it gives `access.invalid_rule`. So does a function that is not an arrow function with a single expression as its body, or whose text has `&&`, `||`, `??` or `?` anywhere: JavaScript would keep one side and drop the other without a word, or never make it. What a function returns, and what `and`, `or` and `not` are given, is a condition, so the `false` of a `===` is refused. Nobody can see what a function called from there decides.
16. The limits of RFC 21 rule 8 count what is written. An attribute and `isReadable` count as one comparison each.

### The role of a plugin

17. The manifest may have `runsAs`, with `role`, which is `<key>.system`, and `grants`. The hooks, jobs and subscriptions of the plugin run with it (FND-20), and so does an action whose `runsAs` names it.
18. A grant there is the name of a right, or an object with `right`, and `where`, `check` and `fields` in the written form of RFC 21. `except` is `{ "except": [...] }`. `{ "attribute": "teams" }` is no value there: a system role is no member. For the same reason, `{ "param": "member" }` is none, and neither is `isReadable()`: each gives `access.invalid_rule`.
19. A right that belongs to a collection or an action of somebody else needs a yes of the app: `mayUse` in `app.config.json`, in the form of `mayWrite` (RFC 14 rules 55 and 56), such as `"mayUse": { "@example/csat": ["ticket.read"] }`. Without it, checking gives `access.needs_yes`. For an enabled plugin, a text there that is no right gives `access.invalid_rule`, at `app.config.json: mayUse["<package>"][<n>]`. Otherwise an old yes would stay after a rename, and count for whatever gets that name later.

    `mayUse` is for what the role of the plugin does: its hooks, jobs and subscriptions, and what its actions read. `mayWrite` (RFC 14) is for what its own actions write. There the right to the action takes the place of the grant (RFC 23 rule 6), so the `fields` of the role do not hold: what counts is `writes` of the action. The app has said yes to a plugin that changes tickets if either of the two is there.
    A condition needs a yes as well. For each collection of somebody else, `core.member` included, of which `where` or `check` compares a field, `<collection>.read` stands in `mayUse`, also if the right itself is the plugin's own. Otherwise a plugin that reads only the surveys whose ticket is unpaid would know which tickets are unpaid. It counts at every depth, from the other side, and under `not`, `some`, `every` and `none`. So does the question whether a related record of somebody else exists at all. Comparing a relation of its own collection by itself needs none. `access.needs_yes` names the grant, the place in the condition and the collection.
    A yes covers the right as a whole: every record, every field, and later versions of the plugin. `where` and `fields` in the manifest say what the plugin asks for today, and a later version may ask for more without a new question.

20. A plugin without `runsAs` may do nothing in a hook, not even with its own collections.
21. `runsAs` of an action of the app names a role of `access/`. That of an action of a plugin names the role in the manifest of this plugin. Anything else gives `access.invalid_rule`, also when the manifest has no `runsAs`.
22. A plugin brings no other roles, restrictions or attributes yet.

### Checking

23. `makeAccess` gives all mistakes in one run as `access.invalid_rule`, each with the file, the role or restriction, the grant and the place in it.
24. The warning `access.wide_child` comes for a role of the app, a collection and a required relation of it to another collection than `core.member` when a grant of the role reads the collection, and
    - this grant does not say `isReadable()` of that relation by itself or as a part of an `and`, and
    - the role reads the parent not at all or only under a condition, or a restriction for reading the parent exists.

    A grant whose `fields` name fields, and not this relation, gives no warning. Who reads by it does not see that there is a parent, and its author has chosen the fields one by one.
25. The warning `access.cannot_create` comes for a role and a collection when it may create there, and a required field without a default is in the `fields` of none of its grants for that.
26. A warning names the roles and collections, and stops nothing.

### One decision

27. A principal says what it is: a member, an agent, a service or a system role. It has roles. An agent also has the person for whom it acts, and `principal.member` is then this person. If another agent called it, it also has that one, and so on back to the first: a chain of at most 3. An agent without a person, an empty chain and a longer one get a rule that fits nothing. So an agent that could not be found never has the rights of its person. A service and a system role have no member.
28. `ruleOf` always gives a rule. It takes a list of principals, and the rule has the sides of all of them: a record fits, and a field is covered, only if every side says so. Restrictions, `isReadable()` and `principal.member` are worked out for each principal by itself as well, and each has to fit. So nobody passes a restriction with the ID or the roles of another one in the list. When the roles of one side have no grant for the right, such as those of an agent whose person has one, or the list is empty, it fits nothing, and `never` is true. The answer is then `access.denied`, before any record is read. A role that does not exist adds nothing. Neither does the role of a plugin, `<key>.system`, for a principal that is not a system role: whoever writes that name among the roles of a member gives them nothing.
29. The rule has `parts`, one for each grant, with its condition before, its condition after and its fields, and `must`, one for each restriction and each side. A record fits when at least one part and every `must` fit. Parts are joined only if both conditions are the same.
30. A field may be read or changed on a record when a part that fits this record covers it. For a change, this has to be one and the same part before and after, for each field that changes. So a condition of one grant never goes with the fields of another, nor the state before by one grant with the state after by another.
31. For an agent, everything is decided once for the person and once for each agent of the chain, each side with its own roles: the grants, the restrictions and each `isReadable()`. A record fits, and a field is covered, only if all sides say so. Their grants are never joined. So the person's side always gives what the person would get alone, also where `isReadable()` stands under `not`, and no agent has more than any before it.
32. Restrictions hold for everybody, also for a system role. Without a member, what `principal.member` compares is unknown, so the restriction refuses.
33. An attribute becomes a condition on the related record: `record.team.in(principal.teams)` asks whether there is a team in which I have a seat. So it is read in the same statement as the ticket, and is never older. Nothing is loaded before, and there is no limit to the number of teams.
34. If the server cannot read the teams, the statement fails, and with it the request.
35. `everywhere` says whether a field can be read on every record that the principals can read together. It is yes when every side has at least one part, and each of its parts covers the field, or one without a condition does. For an empty list it is no. A search, an order, a group or a total may use only such a field.
36. `decide` tests one record in memory and gives the first that applies. For a change it gets the record before, and also the one after as soon as it is known. Until then the caller says "not known yet", and a yes is not the final one. Then each line but the first holds for both:

    | Answer                | When                                                                 |
    | --------------------- | -------------------------------------------------------------------- |
    | `data.not_found`      | The rule for reading does not fit the record before, or fits nothing |
    | `access.denied`       | No part fits, or none that fits before also fits after               |
    | `access.restricted`   | A `must` does not fit. The error has its message                     |
    | `access.field_denied` | A field that was given is not covered. The error names it            |

    So the message of a restriction never reaches somebody who may not see the record. Only for a new record is the first line left out, and the caller has to say that it is new: `reading` can never be absent. The rule for reading is not asked about the record after a change.

### In the app

37. `prepareApp` (RFC 20) loads `access/` in the step `code`, and has a further step `access`, which needs `schema`, `plugins`, `code` and `actions`. RFC 20 rule 18 now speaks only of `collections/`.
38. The warning `access.unused_action` names in one list, with their files, the actions of the app that no role may run. These are its actions from code and the transitions of its collections, and not those whose risk is always `forbidden`. `create`, `update`, `delete` and `restore` of a collection are not named, because leaving one closed is normal. Neither are the actions of `core` and of plugins, which the author of the app did not write, nor the action that a route with `writes` makes: `route.for_nobody` names its address already. `check` shows the warning, and a start does not.

    A role counts if one of its grants names the action, with or without a condition. The role of a plugin counts too: a plugin that marks an invoice as paid is a use of that step. Being named in `runsAs` alone does not count: it says as whom the action runs, and not who may start it.

    An app without `access/` starts. Nobody may do anything in it.

### How large a rule may be

39. The conditions for one right in one collection, those of all roles and restrictions together and with each `isReadable` written out, have at most 500 values. Each value of a list counts. They look at other records in at most 50 places, each `isReadable`, attribute and relation counted wherever it is written out. More of either gives `access.invalid_rule`. Both count for one side. One statement can hold such a rule many times: for each agent of a chain, and for each related collection. If a question would still pass the 60,000 of RFC 16 rule 69, it gives `data.query_too_large` before it reaches the server, and never a `TypeError`. The error names how many comparisons and list values the question itself has, and that it is too large together with the access rules. It gives no number for the rules, and names none of them.
40. The warning `access.unused_field` names for each plugin, in one list, the fields that it adds and that no role in `access/` names. The role of a plugin does not count: no person has it. Without a role of the app that names the field, no person can read or change it (RFC 49 rule 16).

### Several rights in one grant

41. `allow` takes the name of one right or a list of names. A list means exactly what one `allow` for each of its rights would mean, all with the same rule. So every other rule here, every warning and every answer of `ruleOf` speaks of each right by itself. The order says nothing.
42. `where` and `check` are called once for each right, with the records of the collection of that right. So the rights may belong to different collections, and each gets a condition of its own.
43. **What stands beside a list has to count for every right in it.** By rule 6, `fields` beside `time.delete`, or `check` beside `time.read`, gives `access.invalid_rule`. So does a field that the collection of one of the rights does not have. The text names the right, or the collection that has no such field. Nothing is left out for one of them without a word: whoever writes `fields` there would believe that it narrows the deleting too. The fix says to give that right a grant of its own.
44. An empty list gives `access.invalid_rule`, and so does a right that stands twice in one list. An entry that is no right is named by its place, such as `grants[1].right[2]`. The same text at the same place is told once, however many rights it is about. So `&&` in a function is one mistake, and so is a misspelled field for three rights of one collection.
45. A list says each right by its name. There is no sign for "all" or for "all of a collection" in it either (rule 3): a right that a later release or a plugin brings would come to a role without anybody having decided it.
46. The grants of a manifest name one right each, as before (rule 18). They are plain data for whoever decides about a plugin, who compares them one by one with `mayUse`.
47. **What `allow`, `defineRole`, `defineRestriction` and `defineAttribute` are given counts as it is at the moment of the call.** They copy the list of rights, the object with `where`, `check` and `fields`, the lists under `fields` and `except`, and the list `grants`. Whoever changes one of these afterwards changes nothing in a grant or a role that is there already. Otherwise a right that is added to a shared list for a later grant would also come to an earlier one, perhaps without its condition, and no check could see it. What is no list and no plain object is kept as it is, and refused as before. The copy runs no getter, and does not repair or hide a mistake.

### Reading what a record was before

48. A grant for reading may say `history: true` beside `where`: `allow("ticket.read", { where: …, history: true })`. Whoever may read a record by this grant may then read its history too (RFC 25), also from a time when the condition did not fit. Without it, a condition opens the record as it is now. A grant without a condition opens the history anyway.
49. A restriction for reading may say `history: true` as well. If one on a collection does not, nobody reads the history of its records.
50. `pastOf` gives the rule for this. It is that of `<collection>.read`, made for each side only from grants without a condition and those with `history: true`. If rule 49 closes the collection, `never` is true. What `isReadable()` says there is about reading now.
51. `history` is `true` or `false`, and `false` says the same as leaving it out. Any other value gives `access.invalid_rule`, and so does `history` beside a right that is not for reading, or in the manifest of a plugin.

### One answer for many

52. `namesMember` of a rule is true if one of its conditions compares with the member: before, after or in `must`, wherever it stands, also behind a relation. It is read from the finished rule, in which each attribute and each `isReadable()` is written out. If it is false, everybody with the same roles gets the same from the rule.
53. `withoutMember` gives for each side somebody who has its roles and is no member. It comes after the checks of rules 27 and 31, so an agent without a person stays somebody who may do nothing, and an empty list stays empty. By rule 32, what compares with the member refuses them. So if `namesMember` were ever wrong, a shared answer would hold too little, and never too much.
54. Whoever shares an answer asks with `withoutMember`, and takes the answer for all only if no rule that the question used names the member. That includes the rules of related records. Otherwise each is asked about alone.

## Tables and types

No tables. In `contracts`, and passed on by `sdk`: `defineRole`, `defineRestriction`, `defineAttribute`, `allow`, `except`, `related` and `field`. As `defineAction`, they check nothing and never throw. `PluginManifest` gets `runsAs`, `AppConfig` gets `mayUse`. In `access`:

```ts
interface Person {
  readonly member: string;
  readonly roles: readonly string[];
}
export type Principal =
  | ({ readonly kind: "member" } & Person)
  | {
      readonly kind: "agent";
      readonly chain: readonly { readonly roles: readonly string[] }[]; // the first agent, up to the one that asks; never empty
      readonly actsFor: Person;
    }
  | { readonly kind: "service" | "system"; readonly roles: readonly string[] };
export interface Part {
  readonly before: Plain; // `where`; for `create`, the condition on the new record
  readonly after?: Plain; // `check`, or `where`; only for a change
  readonly fields: ReadonlySet<string>; // owner and ID as one text
}
export interface Must {
  readonly must: Plain;
  readonly message: string;
}
export interface Side {
  readonly parts: readonly Part[];
}
export interface Rule {
  readonly never: boolean; // rule 28
  readonly sides: readonly Side[]; // for each principal one; for an agent, the person and each agent of the chain
  readonly must: readonly Must[]; // for each restriction, one for each side
  readonly where: Plain; // all of it before a change as one condition, for a query
  readonly params: Params; // RFC 21
  readonly namesMember: boolean; // rule 52
}
export declare const withoutMember: (principals: readonly Principal[]) => readonly Principal[]; // rule 53
export interface Access {
  ruleOf(principals: readonly Principal[], right: string): Rule; // rule 28
  everywhere(principals: readonly Principal[], collection: Ref, field: Ref): boolean;
  uses(field: FieldRef): boolean; // RFC 25: whether a condition of any grant or restriction uses it
  wholly(principals: readonly Principal[], right: string, field?: Ref): boolean; // RFC 25: a grant without a condition, and no restriction
  pastOf(principals: readonly Principal[], collection: Ref): Rule; // rule 50
  missingFor(
    giver: readonly string[],
    role: string,
  ): readonly { readonly right: string; readonly fields?: readonly Ref[] }[] | undefined; // RFC 38 rules 18 to 21; empty: held; `undefined`: no such role
}
export type Decision =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly code: "data.not_found" | "access.denied" | "access.restricted" | "access.field_denied";
      readonly message?: string;
      readonly fields?: readonly Ref[];
    };
export function decide(question: {
  readonly rule: Rule;
  readonly reading: Rule | "new record";
  readonly record: Loaded; // before a change, or the new one
  readonly after: Loaded | "not known yet" | "no change";
  readonly fields: readonly Ref[]; // those that are given or changed
  readonly declared?: boolean; // the right to the action takes the place of the grant for this record (BEH-19): `access.denied` and `access.field_denied` are not asked
}): Decision;

export interface AccessProblem {
  readonly code:
    | "access.invalid_rule"
    | "access.needs_yes"
    | "access.wide_child"
    | "access.unused_action"
    | "access.cannot_create"
    | "access.unused_field";
  readonly message: string;
  readonly where: readonly string[];
  readonly fix: string;
}
export function makeAccess(options: {
  readonly model: Model;
  readonly catalog: readonly CatalogAction[];
  readonly own: readonly { readonly file: string; readonly name: string; readonly value: unknown }[];
  readonly plugins: readonly {
    readonly key: string;
    readonly package: string;
    readonly runsAs?: unknown;
    readonly mayUse: readonly string[];
  }[];
  readonly shown: (collection: Ref) => Plain; // which records are not deleted: RFC 21 rule 16
}):
  | { readonly ok: true; readonly access: Access; readonly warnings: readonly AccessProblem[] }
  | { readonly ok: false; readonly problems: readonly AccessProblem[] };
```

```
packages/core/contracts/src/access/   define.ts  where.ts
packages/core/access/src/   index.ts  make-access.ts  read-rules.ts  expand.ts  warnings.ts  rule-of.ts  decide.ts
```

## Errors

| Code                   | When                                              | What to do                                                      |
| ---------------------- | ------------------------------------------------- | --------------------------------------------------------------- |
| `access.invalid_rule`  | Rules 1 to 8, 11 to 16, 18, 21, 39, 43, 44 and 51 | Correct the rule. The message says what is expected             |
| `access.needs_yes`     | Rule 19                                           | If you want this, add the right to `mayUse["<package>"]`        |
| `access.wide_child`    | Rule 24, a warning                                | Add `record.<relation>.isReadable()`                            |
| `access.cannot_create` | Rule 25, a warning                                | Name the field, or give it a default                            |
| `access.unused_action` | Rule 38, a warning                                | Give a role a grant for it, or remove the action                |
| `access.unused_field`  | Rule 40, a warning                                | Name the field under `fields` of a grant                        |
| The four of rule 36    | For a request                                     | Ask for the right. `data.not_found` says nothing about a record |

## Security and tenancy

- **Nothing is allowed by itself:** a new collection, a plugin without `runsAs` and an unknown role get nothing (rules 20, 28 and 38).
- **Workspaces:** a rule says nothing of the workspace. RFC 16 ties each table of it, also those behind an attribute.
- **Two at once:** the attribute is read with the record (rule 33). That a change is saved only while the rule holds is for the RFC on saving.
- **A repeat:** a decision changes nothing.
- **A hook that needs a confidential ticket** does not get it: restrictions hold for system roles too. An app that wants it writes the restriction so.
- **A plugin** is code that the app trusts (FND-05). The yes shows what it asks for, and catches mistakes.
- **What a problem shows** goes to whoever runs the check, and holds names from the files of the app, no record.

## What we did not choose, and why

| Alternative                                                    | Why not                                                                                                                                              |
| -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rules as objects of JSON                                       | The editor could not complete the names, and `except` or an attribute would be more words. Plugins have it in the manifest, because nobody runs that |
| Loading "my teams" once for each request                       | A team that was taken away would still count in a long request, and more than 500 would need a rule of their own                                     |
| `except` covering the fields of plugins too                    | A plugin could open its field to everybody, or somebody else's to a role that nobody thought of                                                      |
| Only the last agent of a chain counts, as in RFC 8693          | An agent that may only read could call one that may write, and so get more than it was given                                                         |
| One joined list of grants for an agent and its person          | The condition of one could go with the fields of the other                                                                                           |
| Asking the compiler of TypeScript about `&&`                   | An app may be written in JavaScript, and the check has to hold there too                                                                             |
| `allow("time", ["read", "update"], …)`                         | A search for `time.update` in the code would no longer find who may do it, and rights of two collections would need two grants                       |
| A part of the rule counts only for the rights that can have it | `fields` beside `time.delete` would look like a limit and be none                                                                                    |
| One function in a variable, used in three grants               | It works, and stays allowed. But it is three lines more, and the next right is easily added without it                                               |

## How to test it

| Rules    | Test                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 to 9   | One table of wrong rules, each with its place, all in one run. A plugin adds a field: neither `except` nor a grant without `fields` covers it                                                                                                                                                                                                                                                                                                 |
| 10 to 16 | The conditions of the example, as written out by hand. Each of these is refused: both operators of JavaScript for "or", `&&`, `if`, `?:`, `===`, a condition used twice, an `async` function, a helper that drops one. A circle of two                                                                                                                                                                                                        |
| 17 to 22 | A hook of a plugin without `runsAs`, with one, and with a right that has no yes                                                                                                                                                                                                                                                                                                                                                               |
| 24, 25   | The message with its own copy of the ticket's condition, and a restriction on tickets: a warning. With `isReadable`: none. A ticket that everybody reads: none                                                                                                                                                                                                                                                                                |
| 27 to 34 | Generated: random roles, restrictions, principals and records with many gaps, also agents, and pairs of a record before and after. The answer equals one worked out grant by grant from what was written, each grant across both moments, in memory and on both databases. An agent without a person                                                                                                                                          |
| 27, 31   | A chain of three agents, each lacking another right that its neighbors have: the last one has none of the three. A chain of four, and an empty one, get nothing                                                                                                                                                                                                                                                                               |
| 14, 31   | A restriction with `isReadable()`: the agent may read every ticket and its person may not, and the other way round. Both get nothing. A grant for messages with `isReadable().not()`, by itself and below an `or`: whatever the agent gets, Ana gets too. In a restriction it is refused, also through an attribute. The generated test has `isReadable` under `not` in grants as well                                                        |
| 28, 35   | Two principals, such as a member and the system role of a plugin, each lacking a right that the other has: neither right. An empty list: nothing. Ana leads a confidential ticket: with `leadsOnly`, she and `b.system` together do not get it, and she alone does. A restriction on messages that says `isReadable()` of the ticket, and `b.system` may read no tickets: no message. The same in the generated test                          |
| 29, 30   | One grant for drafts and one for approved documents, both held by one person: setting `approved` is refused. A third grant without a condition allows it                                                                                                                                                                                                                                                                                      |
| 30       | The five cases of S-025.3 with `billing`                                                                                                                                                                                                                                                                                                                                                                                                      |
| 35       | A field covered by all parts, by one without a condition, by one of two                                                                                                                                                                                                                                                                                                                                                                       |
| 36       | Whoever may close and read nothing gets `data.not_found`, also where a restriction stands in the way. Each line, and each pair of lines at once: the upper one is the answer                                                                                                                                                                                                                                                                  |
| 39       | 50 places that look at other records, and 51: a message that follows its ticket, that its project, and that its client. 500 values for one right in one collection, and 501, also when `isReadable` brings some of them. A filter with 100 comparisons of a relation itself, asked by the third agent of a chain, with 500 values in the rule: `data.query_too_large`, with the numbers of the question alone, and nothing reached the server |
| 41 to 46 | The role of the example, written with lists and one by one: `ruleOf` gives the same for each right, and the warnings are the same. Two collections in one list, of which one lacks a field. `fields` beside a `delete`, `check` beside a `read`, an empty list, a right twice, a wrong name in the middle, `&&` in the function: each refused, with its place, all in one run                                                                 |
| 47       | `time.read` for everybody from a list, then `time.delete` is added to that list for a grant with a condition: a worker may not delete the time of somebody else. The same with a name that is added under `fields`, a `where` that is taken out of the object, and a grant that is added to a list which two roles share                                                                                                                      |
| 48 to 51 | `pastOf` for a grant without a condition, one with it and `history: true`, one with it alone, two of them, and an agent whose person has it and who has not. The same with a restriction. `history` as a text, beside `update` and in a manifest: refused                                                                                                                                                                                     |
| 52 to 54 | One rule for each place where the member can stand. An agent without a person beside a sound one with the same roles. The flag set wrong on purpose: nobody hears of a hidden record (RFC 68)                                                                                                                                                                                                                                                 |

**Tried so far:** rules 10 to 15 with a small version of the functions and 15 cases, without a model. The conditions themselves were tried with RFC 21. **Not tried:** rules 27 to 36, and how fast a rule behind two relations is on many records.

## Left out

- A list in `defineRestriction`. It would be read in the same way, and comes when somebody needs it.
- Roles that a workspace makes, handing them out, comparing two grants, agents and tokens as they sign in, asking why (S-042). Such a rule can name a field that was removed later. Then its grant allows nothing, and its restriction refuses everything (S-025.4).
- The rights to settings and secrets (S-046, S-048). They get names of their own, and no grant of a record covers them.
- That a person may read each record that they name to an action with a system role, unless the action says openly that this is not needed (S-025.3). It comes with running actions.
- What a deleted record takes along (RFC 25), and the test after the last hook (RFC 24).
- Naming the roles that a new field reaches in the plan of a migration (S-023.1).
- What counts when one plugin calls another. Decided so far: both have to be allowed. It comes with running actions.
- What happens to a link when the person may not see the record behind it (S-025). It comes with finding and saving records.
- Rules for drafts, languages, parts of a workspace and single records. A role that says nothing about drafts gives only what is public, also when a later release brings drafts.

## Changes

- 2026-12-23, by RFC 37: the right to the description, in rule 3.
- 2026-12-23, rules 21 and 24: what `runsAs` of a plugin's action may name, and the warning also for a role that may not read the parent at all.
- 2026-12-23, rules 1 and 19: a restriction that is made and not exported is a mistake, because what it protects would be open. A condition of a plugin that looks at records of others needs a yes for reading them.
- 2026-12-23, rules 19, 24 and 28: the role of a plugin counts only for a system role. The warning leaves out relations to a member, because they would hide the ones that count.
- 2026-12-23, by RFC 21 rules 32 to 38: rule 12 has amounts of money. One that names no currency gives `access.invalid_rule`.
- 2026-12-23, rule 38: a warning for an action that no role may run. A newcomer waited for an answer that nobody could get.
- 2026-12-23, rules 18, 19 and 24: a trial of a plugin with rights of its own. A yes for a right that does not exist went unnoticed, nobody could tell which yes is for what, a value that fits no record was taken, and the warning came at each start for plugins, where only a yes to more could silence it.
- 2026-12-23, rule 14: no restriction with `isReadable()` turned around. With one, somebody could give a role that shows what they cannot see themselves (RFC 38 rule 15).
- 2026-12-23, rules 2 and 3, `missingFor`: `owner`, and the rights for roles and tokens (RFC 38 and 39).
- 2026-12-23: a role that says nothing about drafts gives none.
- 2026-12-23, rules 8 and 11: a field that a plugin added is called `csat_skip` here too, as everywhere (RFC 49). With a dot, it could be taken for a field behind a relation.
- 2026-12-24, rule 40: a warning for the field of a plugin that nobody can see (S-073.1).
- 2026-12-24, by RFC 59, rule 1: every folder with code takes every kind. A plugin that makes a role, a restriction or an attribute stops the start, because only the app says who may do what.
- 2026-12-26, rules 10 and 41 to 47: one grant for several rights, and what is given counts as it is at the call. The first example product had to write the same condition three times.
- 2026-12-26, rule 38: transitions count too, which roles count, and that only actions of the app are named.
- 2026-12-26, rules 24 and 47: no warning for a grant that names its fields and leaves the relation out, and all four functions copy what they are given.
- 2026-12-26, by RFC 25 rule 48, rules 48 to 51: `history: true` in a grant or a restriction. A condition such as "only when published" would otherwise have given out the draft with the history.
- 2026-12-26, rules 52 to 54: a rule says whether it names the member, so that people with the same roles can share an answer. 1,000 people who listen to changes in one company would otherwise be asked about one by one.
- 2026-12-26, by [RFC 71](./0071-forms-in-code.md): new forms in code. What it says wins over this page until its slices are built.

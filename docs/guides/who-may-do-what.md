<!-- A test runs the commands on this page, so review a change here like code. -->

# Say who may do what

You give the help desk two roles. An agent, a person at the help desk, works on every ticket. A customer sees only the tickets that they wrote themselves. Then you add a limit that holds for everybody.

A test follows this page from top to bottom, so it stays true.

## What does not work yet

- **No action runs, and nobody can sign in.** So nothing in a running app asks your roles yet. They are read and checked, and on this page a small file asks them about two made-up tickets.
- **No record is read from a database.** The made-up tickets stand in that file.
- **You cannot give a role to a person.** The file says who has which.

## Before you begin

Follow [Describe your data](./describe-your-data.md) first. This page goes on in its folder `help-desk`, with its files as they are at the end. If your clone is older than this page, run `git pull` in `frame`, then its install and build commands again. The new files are also in [`tests/fixtures/guide-access/`](../../tests/fixtures/guide-access).

## 1. Ask who may do what

This file asks for two people, Ana and Tom, what each may do with two tickets. Tom wrote one of them, and Eva wrote the other, which has a high priority. You do not have to understand it: it only stands in for the running app.

`who-may.ts`:

```ts
import { decide } from "@unpublished/access";
import { inWords, warningInWords } from "@unpublished/kernel";
import { prepareApp } from "@unpublished/runtime";

const prepared = await prepareApp(import.meta.dirname);
if (!prepared.ok) {
  process.stderr.write(prepared.problems.map(inWords).join(""));
  process.exit(1);
}
const { model, ruleOf, warnings } = prepared.value;
process.stderr.write(warnings.map(warningInWords).join(""));

const ana = { member: "0198c5a0-7c1e-7a35-9d55-3f0c2b6a1e01", roles: ["agent"] };
const tom = { member: "0198c5a0-7c1e-7a35-9d55-3f0c2b6a1e02", roles: ["customer"] };
const eva = { member: "0198c5a0-7c1e-7a35-9d55-3f0c2b6a1e03", roles: ["customer"] };

const fields = model.collections.find(({ name }) => name === "ticket")?.fields ?? [];
const priority = fields.filter(({ name }) => name === "priority");
const ticket = (createdBy: string, level: string) => ({
  value: (field: object) => ("system" in field ? createdBy : level),
  has: () => false,
});
const tickets = { "Tom's ticket": ticket(tom.member, "normal"), "Eva's ticket": ticket(eva.member, "high") };

for (const [name, person] of Object.entries({ Ana: ana, Tom: tom })) {
  const ruleFor = (right: string) => ruleOf([{ kind: "member", ...person }], right);
  const ask = (what: string, right: string, about: typeof fields = []) => {
    const answers = Object.entries(tickets).map(([title, record]) => {
      const question = { rule: ruleFor(right), reading: ruleFor("ticket.read"), record, fields: about };
      const decision = decide({ ...question, after: "no change" });
      return `${title}: ${decision.ok ? "yes" : decision.code}`;
    });
    console.log(`${name}, ${what}. ${answers.join(", ")}`);
  };
  ask("read", "ticket.read");
  ask("read the priority", "ticket.read", priority);
  ask("reopen", "ticket.reopen");
  ask("delete", "ticket.delete");
}
process.exit(0);
```

```sh
node who-may.ts
```

```text
Ana, read. Tom's ticket: data.not_found, Eva's ticket: data.not_found
Ana, read the priority. Tom's ticket: data.not_found, Eva's ticket: data.not_found
Ana, reopen. Tom's ticket: data.not_found, Eva's ticket: data.not_found
Ana, delete. Tom's ticket: data.not_found, Eva's ticket: data.not_found
Tom, read. Tom's ticket: data.not_found, Eva's ticket: data.not_found
Tom, read the priority. Tom's ticket: data.not_found, Eva's ticket: data.not_found
Tom, reopen. Tom's ticket: data.not_found, Eva's ticket: data.not_found
Tom, delete. Tom's ticket: data.not_found, Eva's ticket: data.not_found
```

Ana has the role `agent` and Tom the role `customer`, but no file says yet what these roles may do. Without a role that allows it, **nobody may do anything**, and the app still starts. `data.not_found` is also the answer for a ticket that does not exist. So nobody learns that there is one which they may not see.

## 2. Write two roles

Each file below `access/` exports roles or limits:

`access/roles.ts`:

```ts
import { allow, defineRole, except } from "@unpublished/contracts";

export const agent = defineRole("agent", {
  grants: [
    allow("customer.read"),
    allow("ticket.read"),
    allow("ticket.create"),
    allow("ticket.update"),
    allow("ticket.close"),
    allow("ticket.reopen"),
    allow("ticket.delete"),
  ],
});

export const customer = defineRole("customer", {
  grants: [
    allow("ticket.read", {
      where: ({ record, principal }) => record.createdBy.eq(principal.member),
      fields: except("priority"),
    }),
    allow("ticket.reopen", {
      where: ({ record, principal }) => record.createdBy.eq(principal.member),
    }),
  ],
});
```

| Part     | Meaning                                                                                                                  |
| -------- | ------------------------------------------------------------------------------------------------------------------------ |
| `allow`  | One right: `<collection>.read`, or the name of an action. There is no sign for "all"                                     |
| `where`  | For which records it holds. Without it, for every one                                                                    |
| `fields` | Which fields it covers: a list of names, or all `except` some. Without it, all fields that you wrote for this collection |

`record.createdBy` is the member who created the record. The framework keeps it for each record, so it is not in your schema file. `principal.member` is the member who asks.

```sh
node who-may.ts
```

```text
Ana, read. Tom's ticket: yes, Eva's ticket: yes
Ana, read the priority. Tom's ticket: yes, Eva's ticket: yes
Ana, reopen. Tom's ticket: yes, Eva's ticket: yes
Ana, delete. Tom's ticket: yes, Eva's ticket: yes
Tom, read. Tom's ticket: yes, Eva's ticket: data.not_found
Tom, read the priority. Tom's ticket: access.field_denied, Eva's ticket: data.not_found
Tom, reopen. Tom's ticket: yes, Eva's ticket: data.not_found
Tom, delete. Tom's ticket: access.denied, Eva's ticket: data.not_found
```

- Ana may do all four with both tickets.
- Tom sees his own ticket, but not its priority: `access.field_denied`.
- He may not delete it: `access.denied`. He can see this ticket, so the answer may say so.
- For him, Eva's ticket is not there.

A person with several roles may do what any of them allows.

## 3. Add a limit for everybody

A role only allows. What nobody may do, whatever their role, is a restriction:

`access/limits.ts`:

```ts
import { defineRestriction } from "@unpublished/contracts";

export const keepUrgent = defineRestriction("ticket.delete", {
  must: ({ record }) => record.priority.ne("high"),
  message: "A ticket with a high priority cannot be deleted.",
});
```

```sh
node who-may.ts
```

```text
Ana, read. Tom's ticket: yes, Eva's ticket: yes
Ana, read the priority. Tom's ticket: yes, Eva's ticket: yes
Ana, reopen. Tom's ticket: yes, Eva's ticket: yes
Ana, delete. Tom's ticket: yes, Eva's ticket: access.restricted
Tom, read. Tom's ticket: yes, Eva's ticket: data.not_found
Tom, read the priority. Tom's ticket: access.field_denied, Eva's ticket: data.not_found
Tom, reopen. Tom's ticket: yes, Eva's ticket: data.not_found
Tom, delete. Tom's ticket: access.denied, Eva's ticket: data.not_found
```

Only one answer is different: Ana may not delete Eva's ticket any more, because of its high priority. No role can allow what a restriction refuses. Its `message` is there to tell people why.

## 4. See what a mistake looks like

Write the name of a field and the name of an action wrong:

`access/roles.ts`:

```ts
import { allow, defineRole, except } from "@unpublished/contracts";

export const agent = defineRole("agent", {
  grants: [
    allow("customer.read"),
    allow("ticket.read"),
    allow("ticket.create"),
    allow("ticket.update"),
    allow("ticket.close"),
    allow("ticket.reopen"),
    allow("ticket.delete"),
  ],
});

export const customer = defineRole("customer", {
  grants: [
    allow("ticket.read", {
      where: ({ record, principal }) => record.requestor.eq(principal.member),
      fields: except("priority"),
    }),
    allow("ticket.open", {
      where: ({ record, principal }) => record.createdBy.eq(principal.member),
    }),
  ],
});
```

```sh
node who-may.ts
```

```text
error access.invalid_rule
  Expected: one of these: "subject", "priority", "requester", "resolution", "status", "id", "version", "createdAt", "createdBy", "updatedAt", "updatedBy".
  Where: access/roles.ts: customer: grants[0].where.field
  Fix: correct this part of the condition.
error access.invalid_rule
  No collection and no action gives the right "ticket.open".
  Where: access/roles.ts: customer: grants[1].right
  Fix: write "<collection>.read" or the name of one action. There is no sign for "all".
```

One run names both. No role holds until all of them are right, and `node check.ts` of the page before says the same. A file in `access/` that the framework would not load, such as `notes.md`, is a mistake too, so that no limit is lost without a word.

Put the two names right:

`access/roles.ts`:

```ts
import { allow, defineRole, except } from "@unpublished/contracts";

export const agent = defineRole("agent", {
  grants: [
    allow("customer.read"),
    allow("ticket.read"),
    allow("ticket.create"),
    allow("ticket.update"),
    allow("ticket.close"),
    allow("ticket.reopen"),
    allow("ticket.delete"),
  ],
});

export const customer = defineRole("customer", {
  grants: [
    allow("ticket.read", {
      where: ({ record, principal }) => record.createdBy.eq(principal.member),
      fields: except("priority"),
    }),
    allow("ticket.reopen", {
      where: ({ record, principal }) => record.createdBy.eq(principal.member),
    }),
  ],
});
```

In a condition, write `.and(…)`, `.or(…)` and `.not()`. JavaScript's own `&&`, `||` and `!` are refused, because a part of the condition would be lost.

## Where to read on

| What                                                                          | Where                                         |
| ----------------------------------------------------------------------------- | --------------------------------------------- |
| Every comparison, teams, related records, and AI agents that act for a person | [RFC 22](../rfcs/0022-access-rules.md)        |
| Your data and your own actions                                                | [Describe your data](./describe-your-data.md) |

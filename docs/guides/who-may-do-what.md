<!-- A test runs the commands on this page, so review a change here like code. -->

# Say who may do what

> **There is a newer page about this:** [Who may call a route](../../site/core/routes.md#who-may-call-it).

You give the help desk two roles. An agent, a person at the help desk, works on every ticket. A customer sees only the tickets that they wrote themselves. Then you add a limit that holds for everybody.

A test follows this page from top to bottom, so it stays true.

## What does not work yet

- **This page starts no app.** It tries your roles out with made-up people and tickets, so you need no database. In an app that runs, they count for each request. [Start the help desk](../../tests/support/first-start/README.md) shows it: people sign up there, and you give one of them a role. An app with one company can also give everybody who signs up the same role: name it in the setting `core.signUpRole`, for example `APP__CORE__SIGN_UP_ROLE=customer`. Without it, whoever signs up may do nothing until somebody lets them in. With it, somebody whom you suspended can sign up again with another address, so leave it out if you have to keep people away for good.
- **An app with a mistake in its roles does not start.** `runApp` finds the same mistakes as the checks on this page.

## Before you begin

Follow [Describe your data](./describe-your-data.md) first, and go on in its folder `help-desk`. If your clone is older than this page, run `git pull` in `frame`, then its install and build commands again. The new files are also in [`tests/fixtures/guide-access/`](../../tests/fixtures/guide-access).

## 1. Ask who may do what

This file asks what Ana, an agent, and Tom, a customer, may do with two tickets. Tom wrote one of them. Eva wrote the other, which has a high priority.

You need not understand the file. It calls `decide` itself **only to try the rules out**. Your app will never do that: the framework asks your rules for each action.

`who-may.ts`:

```ts
import { decide } from "@unpublished/access";
import { inWords, warningInWords } from "@unpublished/kernel";
import { prepareApp } from "@unpublished/runtime";

const prepared = await prepareApp(import.meta.dirname, {}, { outside: false });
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
warning access.unused_action
  No role allows these actions, so nobody can use them: ticket.close, ticket.escalate, ticket.reopen, ticket.wait.
  Where: schema/ticket.json, actions/escalate.ts
  Fix: give a role a grant for each, such as allow("ticket.close"), or remove it.
Ana, read. Tom's ticket: data.not_found, Eva's ticket: data.not_found
Ana, read the priority. Tom's ticket: data.not_found, Eva's ticket: data.not_found
Ana, reopen. Tom's ticket: data.not_found, Eva's ticket: data.not_found
Ana, delete. Tom's ticket: data.not_found, Eva's ticket: data.not_found
Tom, read. Tom's ticket: data.not_found, Eva's ticket: data.not_found
Tom, read the priority. Tom's ticket: data.not_found, Eva's ticket: data.not_found
Tom, reopen. Tom's ticket: data.not_found, Eva's ticket: data.not_found
Tom, delete. Tom's ticket: data.not_found, Eva's ticket: data.not_found
```

No file says yet what the two roles may do. The warning names what nobody can use because of that. The app starts all the same, but **what no role allows, nobody may do**. `data.not_found` is also the answer for a ticket that does not exist, so nobody learns of one that they may not see.

## 2. Write two roles

`access/roles.ts`:

```ts
import { allow, defineRole, except } from "@unpublished/sdk";

export const agent = defineRole("agent", {
  grants: [
    allow("customer.read"),
    allow("ticket.read"),
    allow("ticket.create"),
    allow("ticket.update"),
    allow("ticket.close"),
    allow("ticket.reopen"),
    allow("ticket.wait"),
    allow("ticket.escalate"),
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

| Part     | Meaning                                                                                                                                                          |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `allow`  | One right, or a list of them: `<collection>.read`, or the name of an action. There is no sign for "all"                                                          |
| `where`  | For which records: here, those that were created (`createdBy`) by whoever asks (`principal.member`). `eq` means "is equal to". Without `where`, for every record |
| `fields` | Which fields: a list of names, or all `except` some. Without it, all that you wrote for this collection                                                          |

You did not describe `createdBy`: the framework adds it to every record.

**Several rights with the same rule can stand in one list,** such as `allow(["ticket.read", "ticket.update"], { where: … })`. It means the same as one `allow` for each of them. So what stands beside the list has to fit every right in it: `fields` says nothing about deleting, and beside a list with `ticket.delete` the check refuses it. Give such a right an `allow` of its own.

```sh
node who-may.ts
```

```text
warning access.wide_child
  "customer" can read a ticket whose requester it may not read: a record of customer.
  Where: access/roles.ts: customer: grants[0]
  Fix: add `record.requester.isReadable()` to the condition, with `and` if there is one already.
Ana, read. Tom's ticket: yes, Eva's ticket: yes
Ana, read the priority. Tom's ticket: yes, Eva's ticket: yes
Ana, reopen. Tom's ticket: yes, Eva's ticket: yes
Ana, delete. Tom's ticket: yes, Eva's ticket: yes
Tom, read. Tom's ticket: yes, Eva's ticket: data.not_found
Tom, read the priority. Tom's ticket: access.field_denied, Eva's ticket: data.not_found
Tom, reopen. Tom's ticket: yes, Eva's ticket: data.not_found
Tom, delete. Tom's ticket: access.denied, Eva's ticket: data.not_found
```

**The warning stops nothing,** and here it is no mistake. Each ticket names a customer in `requester`, and the role `customer` may not read customers. So the framework asks whether its members should see such a ticket at all. Tom should: he wrote it himself. What `requester` shows him is only an ID, not the record of the customer. In your own app, follow the advice where a hidden record has to hide what belongs to it.

Ana may do everything that the file asks about. Tom sees his own ticket, but not its priority (`access.field_denied`), and he may not delete it (`access.denied`). Eva's ticket is not there for him.

Four things to know when you write your own:

- **Whoever may change a ticket also needs `ticket.read`.** A role with only `ticket.update` gets `data.not_found` for every ticket.
- **Grants add up,** those of one role and those of several. If one of them allows all fields, `except` in another takes nothing away.
- **`except` also shows each field that you add later.** For people from outside, such as customers, a list of the names that they may see is safer.
- **The name in quotation marks counts,** here `"agent"`, not the name of the export.

## 3. Add a limit for everybody

A role can only allow. A restriction refuses, and no role can overrule it. This one lets a ticket be deleted only if its priority is not (`ne`) high:

`access/limits.ts`:

```ts
import { defineRestriction } from "@unpublished/sdk";

export const keepUrgent = defineRestriction("ticket.delete", {
  must: ({ record }) => record.priority.ne("high"),
  message: "A ticket with a high priority cannot be deleted.",
});
```

```sh
node who-may.ts
```

```text
warning access.wide_child
  "customer" can read a ticket whose requester it may not read: a record of customer.
  Where: access/roles.ts: customer: grants[0]
  Fix: add `record.requester.isReadable()` to the condition, with `and` if there is one already.
Ana, read. Tom's ticket: yes, Eva's ticket: yes
Ana, read the priority. Tom's ticket: yes, Eva's ticket: yes
Ana, reopen. Tom's ticket: yes, Eva's ticket: yes
Ana, delete. Tom's ticket: yes, Eva's ticket: access.restricted
Tom, read. Tom's ticket: yes, Eva's ticket: data.not_found
Tom, read the priority. Tom's ticket: access.field_denied, Eva's ticket: data.not_found
Tom, reopen. Tom's ticket: yes, Eva's ticket: data.not_found
Tom, delete. Tom's ticket: access.denied, Eva's ticket: data.not_found
```

One answer changed: Ana may not delete Eva's ticket any more. The `message` is there to tell people why.

### What a record was before

The framework keeps what happened to each record: who changed which field, when, from what to what. Your code reads it with `data.ticket.history(id)`, and other programs with `GET /api/v1/tickets/<ID>/.history`.

**A right with a condition opens a record as it is now, and not what it was before.** Think of articles that visitors may read once they are published. If somebody took a sentence out of the draft, visitors must not find it in the history. So with `where` alone, asking for the history gives `access.denied`.

- **Without `where`,** whoever may read a record may read its history too.
- **With `where`,** you can open it: `allow("ticket.read", { where: …, history: true })`. Do that where the past is no secret, such as for tickets of one's own team. The condition counts for the record as it is now. So when a ticket moves from team Red to team Blue, Blue also reads what happened to it in Red.
- **`fields`** counts in the history as well. A field that somebody may not read is not in it, and neither is its name.
- **A restriction for reading closes the history for everybody,** unless it says `history: true` beside `must` and `message`.
- **Nobody can give away more than they have.** Whoever reads a ticket only as it is now cannot give a role that opens its history.

**It names a member by ID.** To show a name, read the member like any other record: `data["core.member"].get(entry.by.member)`. That needs a right: `allow("core.member.read", { fields: ["name"] })`. The invoicing example does it for a whole list, in [`routes/history.ts`](../../examples/invoicing/routes/history.ts).

The `name` is `null` for somebody who has not given one. A member whom the caller may not see gives `data.not_found`. Your code can only read members. Their name is changed by the action `core.member.update`, and their address stands nowhere in your code.

**The history of a member** is at `GET /api/v1/core/members/<ID>/.history`, and your code reads it with `data["core.member"].history(id)`. It has the name, and besides:

- **`core.roles`** for whoever has the right `core.role.list`, and for the member. `old` lists the roles they lost, and `new` those they got.
- **`core.tokens`** for whoever has the right `core.token.list`, and for the member: the ID and the name of each token, and nothing of its secret.

Nobody else is told that something is missing. The right to read the member comes first: `allow("core.member.read", { where: ({ record, principal }) => record.id.eq(principal.member) })` alone opens nobody's history, not even one's own. That needs `history: true` too.

The old and new values can be read for 90 days, and who changed what for 400. The settings `core.keepValues` and `core.keepHistory` say another number.

## 4. See what a mistake looks like

Write the name of the field wrong:

`access/limits.ts`:

```ts
import { defineRestriction } from "@unpublished/sdk";

export const keepUrgent = defineRestriction("ticket.delete", {
  must: ({ record }) => record.prio.ne("high"),
  message: "A ticket with a high priority cannot be deleted.",
});
```

```sh
node who-may.ts
```

```text
error access.invalid_rule
  "prio" cannot stand here. Expected: one of these: "subject", "priority", "requester", "resolution", "status", "id", "version", "createdAt", "createdBy", "updatedAt", "updatedBy".
  Where: access/limits.ts: keepUrgent: must.not.field
  Fix: correct this part of the condition.
```

The place ends in `must.not.field`, because the framework writes `ne` as "not equal": look for the wrong field in `must`. `node check.ts` refuses the app too. One run names all such mistakes in `access/`, once every file there can be loaded.

A file that cannot hold a rule, such as `access/notes.md`, is a mistake as well. **But some rules are left out, and nothing tells you:**

- one in a file or folder whose name begins with a dot
- one that no file in `actions/`, `hooks/`, `jobs/`, `access/`, `routes/`, `services/` or `features/` exports or imports, such as one in `access.ts`

So after you add a restriction, ask for something that it has to refuse, as you did above. A rule counts from each of these seven folders, and `access/` is only the usual place. So do not keep one for later in another of them. A function that several rules share stands outside of them, such as in `lib/`, because each export in there has to be a rule, an action or something else of the framework.

Put it right again:

`access/limits.ts`:

```ts
import { defineRestriction } from "@unpublished/sdk";

export const keepUrgent = defineRestriction("ticket.delete", {
  must: ({ record }) => record.priority.ne("high"),
  message: "A ticket with a high priority cannot be deleted.",
});
```

To combine conditions, write `.and(…)`, `.or(…)` and `.not()`. JavaScript's own `&&`, `||` and `!` are refused, because a part of the condition would be lost.

## 5. Give a role in an app that runs

An owner gives and takes roles over the API of your app. The page that you write for it sends `POST /api/v1/core/role/give` with `{ "member": "<ID>", "role": "agent" }`. The IDs of the members are at `GET /api/v1/core/members`. To take a role, it sends the same to `/api/v1/core/role/take`.

**Whoever gives a role has to have signed in within the last 10 minutes.** Somebody else may sit at an open browser by then. Otherwise the answer is 401 `auth.step_up_required`, and nothing was changed. Then your page asks for the password, sends it to `/.auth/sign-in` as at every sign-in, and sends the same request once more. With an `Idempotency-Key`, it can keep the same key.

The same holds for making a token with `/api/v1/core/token/create`. Taking a role and stopping a token never wait for that. A program with a token can do none of these: a person has to ask.

In a test of your app, a member has always just signed in, so `ana.run("core.role.give", { member, role: "agent" })` works at once, if the roles of Ana allow it.

## Where to read on

[RFC 22](../rfcs/0022-access-rules.md) has every comparison, teams, conditions over related records, and AI agents that act for a person. [Write and run an action](./write-an-action.md) is the next page.

# Roles and grants

A role says what its members may do. Nobody may do anything that no role of theirs allows. The framework asks for each request, each record and each field, so your code has no check for it.

```ts title="access/sales.ts"
import { allow, defineRole } from "@unpublished/sdk";

export const sales = defineRole("sales", {
  grants: [
    allow("invoice.create"),
    allow(["invoice.read", "invoice.update"], {
      where: ({ record, principal }) => record.createdBy.eq(principal.member),
    }),
  ],
});
```

Whoever has this role writes invoices, and sees and changes only their own. That holds for REST, for your routes, for a list, a sum and a job: `data.invoice.count()` counts fewer for them than for an accountant.

Export it from a file in `access/`. The examples use the invoices of [Getting started](../getting-started.md). How somebody gets a role stands in [Members](./members.md).

## Which rights there are

| Right                                                                   | Lets them                                                                          |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `invoice.read`                                                          | See records, and find, count and add them up                                       |
| `invoice.create`, `invoice.update`, `invoice.delete`, `invoice.restore` | Change records, over the [ready-made addresses](../core/routes.md) too             |
| `offer.send`                                                            | Take a step of a [state](../data/states.md)                                        |
| `invoice.settle`                                                        | Call your own [action](../core/actions.md), or the route or job with this `action` |
| `core.member.read`, `core.role.give` and so on                          | Work with [members](./members.md)                                                  |

There is no sign for "everything". `check` names each right that no role has, and each name that does not exist.

**A right to your own action is enough for what it changes.** For `invoice.settle`, nobody needs `invoice.update`, which would let them change much more. What it reads, they need the right to read.

**Whoever changes a record has to be able to read it.** With `invoice.update` alone, each invoice is 404.

## Only some records

`where` gets the record and who asks:

| You write                                                                  | It means                                |
| -------------------------------------------------------------------------- | --------------------------------------- |
| `record.status.eq("open")`, `ne`                                           | Is, is not                              |
| `record.status.in(["open", "sent"])`, `notIn`                              | One of these, none of these             |
| `record.total.lt({ amount: "1000", currency: "EUR" })`, `lte`, `gt`, `gte` | Less, more                              |
| `record.customer.startsWith("H")`, `contains`                              | Texts                                   |
| `record.due.isSet()`, `isEmpty()`                                          | Has a value, has none                   |
| `record.createdBy.eq(principal.member)`                                    | Is the person who asks                  |
| `record.project.lead.eq(principal.member)`                                 | A field of the record behind a relation |
| `record.project.isReadable()`                                              | They may read the project               |
| `one.and(other)`, `one.or(other)`, `one.not()`                             | Together                                |

**An empty field fits neither `ne` nor `notIn`.** With `record.status.ne("paid")`, an invoice without a status is not found. If you mean those too, add `.or(record.status.isEmpty())`.

Write `.and()` and not `&&`: JavaScript would lose a part of the condition, so it is refused. The function runs once at the start and gives a condition, which the database then applies. So it cannot call your code.

**What belongs to a hidden record** should mostly be hidden too. If a role reads the times of a project and not the project, `check` warns with `access.wide_child`, and names the condition: `record.project.isReadable()`.

## Records that point here

For "the invoices of my team", ask the other way round. `related` takes the records that point to this one:

```ts
import { allow, defineAttribute, defineRole, related } from "@unpublished/sdk";

export const teams = defineAttribute("teams", {
  from: "team",
  where: ({ record, principal }) => related(record, "seats").some((seat) => seat.member.eq(principal.member)),
});

export const agent = defineRole("agent", {
  grants: [allow("ticket.read", { where: ({ record, principal }) => record.team.in(principal.teams) })],
});
```

`seat` is a collection that says who is in which team. The attribute gives "my teams" a name, for as many roles as need it. It is read together with the ticket, so whoever leaves a team sees its tickets no more from then on.

## Only some fields

```ts
allow("invoice.read", { fields: ["customer", "status"] });
allow("invoice.read", { fields: except("total") });
```

A field that they may not read is not in the record. If they ask for it by name, the record says `restricted: ["total"]`. Sorting or filtering by it is refused. The same key beside `invoice.update` says which fields they may change.

`except` also lets them see each field that you add later. For people from outside, name the fields.

## What a change may lead to

`where` looks at the record before the change, and afterwards it has to fit as well. With `check`, something else holds afterwards:

```ts title="access/clerk.ts"
import { allow, defineRole } from "@unpublished/sdk";

export const clerk = defineRole("clerk", {
  grants: [
    allow("invoice.read"),
    allow("invoice.update", {
      where: ({ record }) => record.status.eq("open"),
      check: ({ record }) => record.status.in(["open", "paid"]),
    }),
  ],
});
```

A clerk changes open invoices and can set them to paid. After that, they can change them no more. Without `check`, setting it to paid would be refused, because the invoice is not open then.

## Several grants and roles

They add up. If one of them allows it, it is allowed, and nothing in another role takes it away. For a limit that holds for everybody, write a [restriction](./restrictions.md).

## Ask what they may do

`data` leaves out what somebody may not see, and refuses what they may not change. Sometimes your code has to know it before, such as to choose the fields of a list, or to show a button. `can` stands beside `data`:

```ts title="routes/overview.ts"
import { route } from "@unpublished/sdk";

export const overview = route("GET /overview", {
  async handle({ data, can }) {
    const invoices = await data.invoice.find({
      select: (await can("invoice.read", "email")) ? ["customer", "email"] : ["customer"],
    });
    return { invoices, mayCreate: await can("invoice.create") };
  },
});
```

| You write                            | It says                                                         |
| ------------------------------------ | --------------------------------------------------------------- |
| `await can("invoice.read", "email")` | Whether they can read this field on every invoice that they see |
| `await can("invoice.settle")`        | Whether they have this right without a condition                |

If it depends on the record, the answer is no. It is also no if nobody is signed in, and for each change if they came with a token that only reads. Without a field, it says nothing about single fields: changing one that the role leaves out is refused all the same. A right or a field that does not exist throws a `TypeError`.

**`can` needs `await`.** If you forget it at `can` itself, the request fails. If you wrap `can` in an `async` function of your own, nobody can tell: `if (!mayPrice())` is always false. Call `can` where you decide, or switch on the rule of your linter that finds promises in conditions (`no-misused-promises` of typescript-eslint).

It is there in routes, rules around them, `load`, `extend`, actions, hooks, services and jobs. Not where a role reads in place of a person: with `runsAs`, and in the hooks and jobs of a plugin, it throws. In the body of a stream it throws too, so ask before, and keep the answer. It takes no check away: what it allowed is asked again when it happens.

## Code with rights of its own

Somebody should be able to start something that needs more than they have. Then the route, the action or the job names a role in `runsAs`, and reads with the rights of that one:

```ts title="access/reporter.ts"
import { allow, defineRole } from "@unpublished/sdk";

/** No person has this one. */
export const reporter = defineRole("reporter", { grants: [allow("invoice.read", { fields: ["total", "status"] })] });
```

```ts title="routes/turnover.ts"
import { route } from "@unpublished/sdk";

export const turnover = route("GET /turnover", {
  roles: ["sales"],
  runsAs: "reporter",
  handle: ({ data }) => data.invoice.sum("total", { status: "paid" }),
});
```

Somebody in sales sees the total of all invoices, and no invoice of a colleague. Give such a role only what this code needs. `roles` says who may call it, because the rights of the caller no longer decide.

## Try it

```ts title="tests/roles.test.ts"
import assert from "node:assert/strict";
import { join } from "node:path";
import { test } from "node:test";
import { testApp } from "@unpublished/testing";

const app = await testApp(join(import.meta.dirname, ".."));

test("sales see their own invoices only", async () => {
  const company = await app.workspace();
  const ana = await company.member({ roles: ["sales"] });
  const ben = await company.member({ roles: ["sales"] });
  const { id } = await ana.run("invoice.create", {
    customer: "Harbor",
    email: "harbor@example.com",
    total: { amount: "120.00", currency: "EUR" },
    due: "2026-02-01",
  });
  assert.equal((await ana.get(`/api/v1/invoices/${id}`)).status, 200);
  assert.equal((await ben.get(`/api/v1/invoices/${id}`)).status, 404);
  assert.equal((await ben.get("/turnover")).status, 200);
});
```

## Options

`defineRole(name, { grants })`. A name has small letters, digits and hyphens, 40 at most. `public` is taken. The role that every app has is [`core.owner`](./members.md#the-owner), so `owner` is free for one of yours.

`allow(right, options)` takes one right or a list. The options hold for each of them:

| Option    | Type                            | Default       | What it does                                                                                                 |
| --------- | ------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------ |
| `where`   | function that gives a condition | every record  | For which records                                                                                            |
| `check`   | function that gives a condition | as in `where` | What has to hold after the change                                                                            |
| `fields`  | list of names, or `except(…)`   | all           | Which fields they may read or change                                                                         |
| `history` | `true`                          | `false`       | Beside `where`: they may read the [history](../data/history.md) too, also from before the condition was true |

## Errors

| Status | `code`                | When                                                                            |
| ------ | --------------------- | ------------------------------------------------------------------------------- |
| 403    | `access.denied`       | No role allows it, for a record that they may see                               |
| 403    | `access.field_denied` | They may not read or change this field                                          |
| 404    | `data.not_found`      | They may not see the record. It is the same answer as for one that is not there |

At the start and in `check`: `access.invalid_rule` names a mistake in a rule, with its file. The app does not start with one. `access.unused_action` (a right that nobody has), `access.wide_child` and `access.cannot_create` are only warnings.

## Coming from NestJS

| NestJS                                               | Here                                  |
| ---------------------------------------------------- | ------------------------------------- |
| `@Roles("admin")`, `RolesGuard`, `Reflector`         | `allow(…)` in a role                  |
| CASL: `can("read", Invoice, { createdBy: user.id })` | `allow("invoice.read", { where: … })` |
| `accessibleBy(ability)` in each query                | Nothing. Every query has it           |
| `if (invoice.ownerId !== user.id) throw …`           | Nothing                               |
| `user.roles.includes("boss")`                        | `await can("invoice.read", "total")`  |
| `@Exclude()`, a DTO for each role                    | `fields`                              |

## Related

- [Restrictions](./restrictions.md) · [Members](./members.md) · [Routes](../core/routes.md#who-may-call-it)
- Reference: [`fw-dev routes`](../reference/cli/routes.md)

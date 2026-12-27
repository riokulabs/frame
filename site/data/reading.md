# Reading

`data` has each collection by its name. Every method gives only what the caller may see, so there is no condition for the company or for the rights in your code.

```ts title="routes/late.ts"
import { lt, route, today } from "@unpublished/sdk";

export const late = route("GET /invoices/late", {
  async handle({ data }) {
    const invoices = await data.invoice.find({
      where: { status: "open", due: lt(today()) },
      sort: ["due"],
    });
    return invoices;
  },
});
```

`data` is there in routes, jobs, services, actions and hooks, always the same. The examples use the invoices of [Getting started](../getting-started.md).

**How new an answer is:** what the caller saved before is there at once, and what others saved after 5 seconds at the latest. For a page that shows what counts right now, such as the balance of an account, ask with `strong: true`. Then everything is there that was saved before the request began:

```ts
const invoice = await data.invoice.get(id, { strong: true });
const open = await data.invoice.find({ where: { status: "open" }, strong: true });
```

Today every answer is that new, with one database server. Write `strong` all the same where it matters: once the app also reads from copies of the database, only that is promised. An action always reads the newest, so there it changes nothing.

**`strong` keeps nobody else out.** Two payouts at the same moment can both read that there is enough money, and both go through. So before you save something because of what you read, lock the record first, all in one route with `writes`:

```ts
const { stock } = await data.product.get(product, { lock: true }); // Whoever comes second waits here.
if (stock < 3) refuse("There are not enough left.");
await data.product.update(product, { stock: stock - 3 });
```

[Count](./saving.md#count) says more about it.

On this page: [which method](#which-method) · [conditions](#conditions) · [or](#or) · [older than](#older-than) · [the next page](#the-next-page) · [long lists](#long-lists) · [fields that are hidden](#fields-that-are-hidden) · [limits](#limits)

## Which method

| Method                         | Gives                                        | If nothing fits                |
| ------------------------------ | -------------------------------------------- | ------------------------------ |
| `get(id)`                      | One record                                   | Ends with 404 `data.not_found` |
| `findOne({ email })`           | The first that fits, by its ID               | `undefined`                    |
| `find({ where, sort })`        | A list of all that fit                       | An empty list                  |
| `page({ where, sort, limit })` | `{ records, more, next }`: the first `limit` | `records` is empty             |
| `each({ where, sort })`        | One after another, for `for await`           | No round                       |
| `exists({ email })`            | `true` or `false`                            | `false`                        |
| `count({ status: "open" })`    | The exact number                             | `0`                            |
| `sum("total", { … })`          | The exact sum, which the database works out  | See [Adding up](#adding-up)    |

**The list of `find` is complete,** and never cut off without a word. So it takes no `limit`. Above 10,000 records, your code gets an error and no part of the list. Then take [`each`](#long-lists).

Without a condition, `find({})`, `each({})`, `count()` and `sum("total")` mean every record. `findOne` and `exists` need one.

**A record that is hidden is like one that does not exist.** `get` gives the same 404 for both. Only `exists` is stricter: somebody who may not see all records gets 403 `access.denied` in place of a `false` that would be wrong.

**`undefined` in a condition is an error,** and never "everything". So is an empty `where: {}`: leave it out if you mean all. That way, a value that you forgot cannot open the whole list.

**`data` always gives what is stored,** as far as the caller may see it. No [plugin](../plugins/using.md) can change that. One that has something else to give, such as a text in another language, gives it only to whoever asks the plugin.

## Conditions

A value means "is equal". Everything else has a function from the SDK:

```ts
import { both, gt, gte, lt, not, oneOf } from "@unpublished/sdk";

data.invoice.find({ where: { status: "open" } });
data.invoice.find({ where: { status: not("paid") } });
data.invoice.find({ where: { customer: oneOf(["Harbor", "Bridge"]) } });
data.invoice.find({ where: { due: both(gte("2026-01-01"), lt("2026-02-01")) } });
data.invoice.find({ where: { total: gt({ amount: "100", currency: "EUR" }) } });
```

Several fields together all have to fit.

| Function                          | Fits                                               | For                                                                     |
| --------------------------------- | -------------------------------------------------- | ----------------------------------------------------------------------- |
| a value                           | The same value                                     | All but `text`, `float`, amounts, `period` and `zonedDatetime`          |
| `not("paid")`, `not(oneOf([…]))`  | Everything else, also an empty field               | A value, or another function of this table                              |
| `oneOf([…])`                      | One of these                                       | The same, without `boolean`                                             |
| `lt`, `lte`, `gt`, `gte`          | Less, at most, more, at least                      | `string`, numbers, amounts, `date`, `time`, `datetime`, `zonedDatetime` |
| `both(one, other)`                | Two at once, for a range                           | Two of the others in this table                                         |
| `empty()`, `notEmpty()`           | No value, any value                                | All                                                                     |
| `startsWith("Har")`               | How a text begins                                  | `string`, `text`                                                        |
| `contains("arb")`                 | A part of a text, see below                        | `string`, `text`                                                        |
| `ieq`, `istartsWith`, `icontains` | The same three, without regard to case and accents | `string`                                                                |

- **A `zonedDatetime`** is compared by its moment: 8 in New York comes after 8 in Berlin. The other side is a moment, such as `gte(now())` or `lt("2027-03-01T07:00:00Z")`, or a time with its zone, `gte({ local: "2027-03-01T08:00:00", zone: "Europe/Berlin" })`. There is no "equal", because 8 in Berlin and 7 in London are one moment and two appointments. `today()` begins at midnight in UTC, and not in the zone of the appointment. And only a question can compare it, not a [role](../people/roles.md).
- **A `period`** takes only `empty()` and `notEmpty()`.
- **An amount** is compared only with others in the same currency.
- **`null` is no value to look for.** Take `empty()`, and `notEmpty()` in place of `not(null)`.
- **`not` with an amount** does not find amounts in another currency.
- **`contains` and `icontains` need company:** beside them, a condition that leaves few records, with an ID, a relation, or a field that comes first in an index. Alone, the database would have to look into every record, so the question is refused with `data.query_too_large`.

**A field of a related record** has a dot in its name: `{ "customer.city": "Berlin" }`. That, and "invoices with a line for chairs", stands in [Relations](./relations.md#find-by-a-related-record).

## Or

Several values of one field are `oneOf`. For "or" between fields, write the condition in its long form:

```ts title="routes/urgent.ts"
import { route } from "@unpublished/sdk";

export const urgent = route("GET /invoices/urgent", {
  async handle({ data }) {
    const invoices = await data.invoice.find({
      where: {
        and: [
          { not: { field: "status", op: "eq", value: "paid" } },
          {
            or: [
              { field: "due", op: "lt", value: { today: 0 } },
              { field: "customer", op: "startsWith", value: "Har" },
            ],
          },
        ],
      },
    });
    return invoices;
  },
});
```

A comparison has `field`, `op` and, except for `isEmpty`, `value`. `op` is `eq`, `in`, `lt`, `lte`, `gt`, `gte`, `startsWith`, `contains`, `ieq`, `istartsWith`, `icontains` or `isEmpty`. `{ today: 0 }`, `{ now: true }` and `{ startOf: "month" }` stand for a time.

- **Do not mix the two forms.** Inside `and`, `or` and `not`, only the long one works.
- **Only `find` and `each` take the long form.** `count`, `sum`, `findOne` and `exists` take the short one.

## Older than

```ts title="routes/old.ts"
import { lt, now, route, today } from "@unpublished/sdk";

export const old = route("GET /invoices/old", {
  async handle({ data }) {
    return {
      weekLate: await data.invoice.count({ status: "open", due: lt(today("-7 days")) }),
      madeLongAgo: await data.invoice.count({ createdAt: lt(now("-12 hours")) }),
    };
  },
});
```

| Function                                         | Means                                   | You can add                           |
| ------------------------------------------------ | --------------------------------------- | ------------------------------------- |
| `today()`, `today("-7 days")`, `today("1 week")` | Today, or so long before or after it    | Days and weeks                        |
| `now()`, `now("-2 hours")`                       | This moment, or so long before or after | Seconds, minutes, hours, days, weeks  |
| `startOf("day")`, `"week"`, `"month"`, `"year"`  | When it began. A week begins on Monday  | Nothing. Only for a field with a time |

`today` and `now` fit a field with a day and one with a time. Beside a time, `today()` is the beginning of the day.

**A day begins at midnight in UTC** for all of them.

These functions are better than `Date.now()`: a test can move their time with `app.clock`, and in a job they are the same in each try.

## The next page

`page` gives as many records as its `limit` says, 200 at most, and `more` says whether there are others. `next` leads to the one behind it:

```ts title="routes/pages.ts"
import { integer, route, text } from "@unpublished/sdk";

export const pages = route("GET /invoices/pages", {
  query: { limit: integer({ default: 20, min: 1, max: 100 }), after: text() },
  async handle({ data, query: { limit, after } }) {
    const { records, next } = await data.invoice.page({
      sort: ["-due"],
      limit,
      ...(after !== undefined && { after }),
    });
    return { records, next };
  },
});
```

`next` is missing on the last page. It is a `text()`, since it can be longer than a `string()`. You can hand it to the browser: it works only for the same person and the same question. With another one, it is 422 `data.page_mark_invalid`.

Nothing is left out or comes twice when somebody adds a record meanwhile, as it would with `offset`. For "page 7 of 12", take `offset`, and `count: "exact"` for the number of all.

## Long lists

`each` reads as many as there are, without having all of them in memory:

```ts title="routes/totals.ts"
import { route } from "@unpublished/sdk";

export const totals = route("GET /invoices/customers", {
  async handle({ data }) {
    const customers = new Set<string>();
    for await (const { customer } of data.invoice.each({ select: ["customer"], sort: ["customer"] })) {
      customers.add(customer);
    }
    return [...customers];
  },
});
```

It takes `where`, `sort`, `select` and `include`, and no `limit`. What others change meanwhile counts as it is when its turn comes. For thousands of records, use it in a [job](../core/jobs.md): a route has 30 seconds, and with `writes` only 5.

## Adding up

```ts
await data.invoice.count({ status: "open" }); // 12
await data.invoice.sum("total", { status: "open" }, { currency: "EUR" }); // { amount: "200.5000", currency: "EUR" }
await data.invoice.sum("total"); // One amount for each currency.
```

Never read a list to add it up: `sum` is exact, and does not depend on how many records there are. It works for `integer`, `bigint`, `decimal` and `money`. A number comes as a text with every digit, such as `"0"` over nothing. An amount has four digits behind the point.

`count()` and `sum` with options and no condition take `all()` in its place: `sum("total", all(), { currency: "EUR" })`.

## Fields that are hidden

A role can allow a record without some of its fields. Then your code meets one of three things:

| You                                          | What happens                                                                                   |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Return the record                            | The field is left out. From `find`, `findOne` and `each`, `restricted` names it. Nothing to do |
| Read the field: `invoice.total`              | 403 `access.field_denied`, so that nobody takes it for empty                                   |
| Use it in a condition, in `sort` or in `sum` | 403 `access.field_not_readable`, because the answer would give it away                         |

To show a sum only to those who may see it, catch that one error:

```ts title="routes/summary.ts"
import { DataError, route } from "@unpublished/sdk";

export const summary = route("GET /invoices/summary", {
  async handle({ data }) {
    const count = await data.invoice.count();
    try {
      return { count, total: await data.invoice.sum("total") };
    } catch (error) {
      if (error instanceof DataError && error.code === "access.field_not_readable") {
        return { count };
      }
      throw error;
    }
  },
});
```

This works in a route that only reads. With `writes`, the change fails with the error, also if you catch it.

## Options

Of `find`. `each` has the first four and `strong`.

| Option    | Type                    | Default              | What it does                                                                                                                                                    |
| --------- | ----------------------- | -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `where`   | condition               | every record         | Which records                                                                                                                                                   |
| `sort`    | up to 3 names           | by the ID            | `"-due"` turns it round. `"customer.name"` sorts by a related record. An empty value is the lowest. Not by a `text`, an amount, a `period` or a relation itself |
| `select`  | names of fields         | all that are allowed | Only these fields. `id` and `version` always come                                                                                                               |
| `include` | names of relations      | none                 | [Related records](./relations.md#bring-related-records-along)                                                                                                   |
| `limit`   | 1 to 200                | all of them          | How many on one page                                                                                                                                            |
| `after`   | text                    | the first page       | `next` of the page before                                                                                                                                       |
| `offset`  | number                  | 0                    | How many to pass over. Not beside `after`                                                                                                                       |
| `count`   | `"exact"` or `"capped"` | off                  | How many there are on all pages, as `{ count, more }`. `"capped"` stops at 10,000                                                                               |
| `strong`  | `true`                  | off                  | Also what others saved in the last 5 seconds                                                                                                                    |

`get` takes `select`, `include`, `strong` and `lock`, `findOne` takes `include` and `strong`, and `count` and `sum` take `strong`. `exists` always has it. `find`, `each`, `findOne`, `count` and `sum` also take `{ certain: true }` as the last argument: then somebody who may not see every record gets 403 `access.denied`, and never a part that looks like the whole.

## Limits

| What                                            | Limit                                               |
| ----------------------------------------------- | --------------------------------------------------- |
| Records on one page                             | 200                                                 |
| Records in one answer, with all that come along | 10,000                                              |
| Fields in `sort`                                | 3                                                   |
| Relations inside each other in `include`        | 3                                                   |
| Relations inside each other in a condition      | 2, and 10 in all                                    |
| Texts of the type `text` in one answer          | 16,000,000 bytes, but the first record always comes |
| Comparisons in a condition                      | 100, and 8 levels of `and`, `or` and `not`          |
| Values in one `oneOf`                           | 1,000                                               |
| Time for one question                           | 5 seconds, and 1 minute in a job that only reads    |

## Errors

**A question that is wrong in your code is not the caller's fault.** In a route, they get 500 `system.unexpected`, and the log has the line in your code. Those are the two with 500 here, and also `undefined` in a condition.

| Status | `code`                      | When                                                 | What to do                                                   |
| ------ | --------------------------- | ---------------------------------------------------- | ------------------------------------------------------------ |
| 403    | `access.denied`             | `exists` or `certain`, and some records are hidden   | Allow all of them, or use `findOne`                          |
| 403    | `access.field_denied`       | Your code reads a hidden field                       | Leave it out, or allow it                                    |
| 403    | `access.field_not_readable` | A hidden field in a condition, in `sort` or in `sum` | See [above](#fields-that-are-hidden)                         |
| 404    | `data.not_found`            | `get`, and there is no such record, or it is hidden  | Nothing, or `findOne({ id })` for an answer without an error |
| 422    | `data.page_mark_invalid`    | `after` belongs to another question or person        | Begin with the first page                                    |
| 422    | `data.query_too_slow`       | It took too long                                     | Add an index, or a condition that leaves fewer               |
| 500    | `input.invalid`             | A wrong field, value or form in the question         | The message names the place                                  |
| 500    | `data.query_too_large`      | Over one of the limits, or `contains` alone          | Use `each`, `sum` or `page`                                  |

## Coming from Prisma or TypeORM

| Prisma                           | Here                                                  |
| -------------------------------- | ----------------------------------------------------- |
| `findUnique({ where: { id } })`  | `get(id)`, or `findOne({ id })` without an error      |
| `findMany({ where, orderBy })`   | `find({ where, sort })`                               |
| `findMany({ take })`             | `page({ limit })`, which gives `{ records, more }`    |
| `cursor`, `skip: 1`              | `after: next`                                         |
| `{ due: { lt: new Date() } }`    | `{ due: lt(today()) }`                                |
| `{ status: { not: "paid" } }`    | `{ status: not("paid") }`, which finds empty ones too |
| `{ status: { in: […] } }`        | `{ status: oneOf([…]) }`                              |
| `OR: […]`                        | `{ or: […] }`, in the long form                       |
| `include: { lines: true }`       | `include: { lines: true }`                            |
| `aggregate({ _sum })`, `count()` | `sum("total")`, `count()`                             |
| `groupBy`                        | Not there. One `sum` for each group                   |
| `$queryRaw`                      | Not there                                             |

## Related

- [Relations](./relations.md): records that belong together
- [Routes](../core/routes.md) and [Jobs](../core/jobs.md)

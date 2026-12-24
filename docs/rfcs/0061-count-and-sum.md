# RFC 61: Counting and adding up in code

Status: accepted

Stories: S-050.3, S-050.4, S-017.2, S-017.3

Decisions used: DAT-20, AUT-02

## What a developer writes

The two numbers on the page of a project:

```ts
export const summary = route("GET /projects/:project/summary", {
  params: { project: id("project") },
  async handle({ params, data }) {
    const open = { project: params.project, status: "open" };
    return {
      unpaid: await data.invoice.count(open), // 12
      late: await data.invoice.count({ ...open, dueAt: { lt: { today: 0 } } }), // 3
      sum: await data.invoice.sum("total", open), // "1250.00"
    };
  },
});
```

The same with Drizzle, as it is often used with NestJS:

```ts
const [row] = await this.db
  .select({ unpaid: count(), sum: sum(invoices.total) })
  .from(invoices)
  .where(and(eq(invoices.orgId, orgId), eq(invoices.projectId, id), eq(invoices.status, "open")));
return { unpaid: row.unpaid, sum: row.sum ?? "0.00" };
```

There, whoever forgets `orgId` adds up the invoices of all customers, and nobody asks whether the caller may see them. Here, both numbers know the caller.

**Amounts with a currency** never mix:

```ts
await data.expense.sum("fee", open); // [{ amount: "15.00", currency: "EUR" }, { amount: "7.00", currency: "USD" }]
await data.expense.sum("fee", open, { currency: "EUR" }); // { amount: "15.00", currency: "EUR" }
```

## Which records

- **The first argument of `count` and the second of `sum` say which.** A plain value means "is equal". An object holds comparisons of [RFC 21](./0021-conditions.md) by their names, such as `{ gte: from, lt: to }` or `{ in: ["open", "late"] }`, and `{ isEmpty: true }` or `false`. The times of [RFC 27](./0027-finding-records.md) rule 3, such as `{ today: 0 }`, work too. All of it has to hold.
- **`findOne` and `exists` take the same,** so there is one short form to learn. What it cannot say, such as "or", is a question for `find` or `totals`.
- **A field that does not exist is an error while writing.** For the options of an `enum` and the states, the editor makes suggestions, but takes any text: otherwise `open` above could not stand in a variable of its own. A wrong one fails at the first call with `input.invalid`, as in `find`.
- **Without this argument, every record counts** that the caller may see. An empty object, and `undefined` or `null` for a field, throw a `TypeError`: a value that was forgotten must not count everything.

## Rights

- **Whoever may not read the collection gets `access.denied`, 403, and never 0.**
- **Hidden records do not count.** If 2 of 40 invoices are hidden from Ana, it is 38, and nothing says that there are more.
- **A field must be readable on every invoice that the caller may see,** the one that is added up and each one that is compared. Otherwise it is `access.field_not_readable`, 403, which names the field. Ana may see the margin on her own invoices only: a sum over all would tell her that of the others, and a sum over her own alone would be a wrong number that looks right.
- **To decide something, ask for certainty.** "No refund yet" is wrong if one is only hidden. `exists` is always certain: who may not see everything is refused. `count` and `sum` are so with `{ certain: true }` as their last argument, as in `find`.
- **Whose rights** they are is as for every other question: those of the caller, of the role in `runsAs`, and in a plugin also those of its own role.

## Numbers

- **`count` is a number,** and exact.
- **`sum` is a text with every digit,** also for whole numbers, because a sum may be larger than JavaScript can hold. It has as many digits after the point as the field. The database adds up, never as a `float`. To go on calculating, `Decimal.from(sum)` takes it ([RFC 34](./0034-exact-amounts-in-code.md)).
- **It adds up `integer`, `bigint`, `decimal` and `money`.** A `float` is refused with `input.invalid`, because two databases could give two sums.
- **Empty values do not count.** Over nothing at all, the sum is `"0"` with the digits of the field, such as `"0.00"`, as with `Decimal.sum`. For `money` it is an empty list, or 0 in the currency that was named.
- **`money` gives one amount for each currency,** by its letters from A to Z. A currency that only hidden records have is not named. With `{ currency }`, only amounts in this one count.

## At the same time

- **In a route that only reads,** all questions see the database at one moment, so the count and the sum fit together.
- **In a change,** they see what it has changed so far, and lock nothing. Two requests can both count 9 and both add the tenth. A limit such as "at most 10" needs a lock on the record they belong to, `get(project, { lock: true })` before the count, or [RFC 40](./0040-giving-out-once.md).

## What we decided

| Question                                                 | Answer                                                                                                                                                                          |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Why is a sum over nothing 0 here, and empty in `totals`? | In code, everybody would write `?? "0"`. In `totals`, with an average beside it, "no value" is an answer of its own. So `totals` stays as it is                                 |
| Averages, smallest and largest, groups?                  | `totals` of RFC 27, in code too: `data.invoice.totals({ groupBy: ["status"], totals: { sum: { sum: "total" } } })`. Two short names for what nearly every page needs are enough |
| Several numbers in one statement?                        | `totals` again. `count` and `sum` are one statement each                                                                                                                        |
| Why does `count` not stop at 10,000, as in a list?       | It is the code of the app that asks, and it needs the right number. A list for people keeps its limit                                                                           |
| Why no number that says "some are hidden"?               | That alone would tell that they exist (S-050.3)                                                                                                                                 |

## What it costs

- **Each reads every record that fits.** Without an index that fits, that is the whole company's part of the table. It ends after 5 seconds with `data.query_too_slow`, as for every question. A number that is needed on each page and grows for years is better kept as a total ([RFC 41](./0041-totals-that-can-be-counted-again.md)).
- `sum` for `money` groups by currency in the database, so its answer stays small.

## Order of building

|     | Slice                                                                          | Needs |
| --- | ------------------------------------------------------------------------------ | ----- |
| 1   | The short form with comparisons, in `findOne` and `exists` too, and `count`    |       |
| 2   | `sum` for numbers and `money`, compared on both databases with the sum in code | 1     |
| 3   | `totals` in code, by RFC 27 rules 28 to 37                                     | 2     |

They exist as `data.invoice.count` in a route (RFC 58), and as `ctx.data("invoice").count` in actions and hooks.

**Tried:** the types with TypeScript 7. **Not tried:** the time that a sum over many records takes.

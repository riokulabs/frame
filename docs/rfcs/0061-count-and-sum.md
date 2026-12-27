# RFC 61: Counting and adding up in code

Status: accepted

Stories: S-050.3, S-050.4, S-017.2, S-017.3

Decisions used: DAT-20, AUT-02

## What a developer writes

The two numbers on the page of a project:

```ts
import { id, lt, route, today } from "@riokulabs/frame";

export const summary = route("GET /projects/:project/summary", {
  params: { project: id("project") },
  async handle({ params, data }) {
    const project = await data.project.get(params.project); // 404 if there is none for the caller
    const open = { project: project.id, status: "open" };
    return {
      unpaid: await data.invoice.count(open), // 12
      late: await data.invoice.count({ ...open, dueAt: lt(today()) }), // 3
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
await data.expense.sum("fee", open); // [{ amount: "15.0000", currency: "EUR" }, { amount: "7.0000", currency: "USD" }]
await data.expense.sum("fee", open, { currency: "EUR" }); // { amount: "15.0000", currency: "EUR" }
```

## Which records

- **The first argument of `count` and the second of `sum` say which.** A plain value means "is equal". For all else there is a function, as in Drizzle: `lt`, `lte`, `gt`, `gte`, `oneOf(["open", "late"])` (an empty list fits nothing), `empty()`, `notEmpty()`, and those for texts of [RFC 21](./0021-conditions.md), such as `startsWith`. `both(gte(from), lt(to))` asks for two at once. For times there are `today("1 day")` for tomorrow, `now("-2 hours")` and `startOf("month")` ([RFC 27](./0027-finding-records.md) rule 3). They stand where a value stands, so `dueAt: today()` means "is today". All of it has to hold.
- **`not`, a path, `some` and `none`** say the rest ([RFC 71](./0071-forms-in-code.md) rules 7 to 14). `not("open")` and `not(oneOf(["open", "late"]))` fit whatever is not so, also an empty field. `"customer.name"` is the name behind the relation, over two relations at most. `"line.repair": some({ price: gt(5) })` stands at a relation from the other side, and `none()` alone says that there is nothing there. Behind a record that the caller may not see, nothing fits.
- **A length of time is written in words** ([RFC 71](./0071-forms-in-code.md) rules 15 and 16). `today` takes days and weeks, and `now` also seconds, minutes and hours, up to 10,000 days. `today()` beside a `datetime` is the beginning of that day, and `now()` beside a `date` is that day.
- **Only these functions make a comparison.** What came in as JSON is never one: an object or a list that they did not make, also an empty one, throws a `TypeError` that names the field, and so does a value inside a comparison that is not of the type of the field. Otherwise somebody could send `{ "code": { "isEmpty": false } }` where the code expects a text, and find the invitation of somebody else.
- **`findOne` and `exists` take the same,** apart from `all()`, and so does `where` in `find` and `each`. So there is one short form to learn. What it cannot say, such as "or", is said in the long form of [RFC 21](./0021-conditions.md), in `find`, `each` or `totals`.
- **A field that does not exist is an error while writing.** For the options of an `enum` and the states, the editor makes suggestions, and a text that is written out and is no option is an error too. A variable of which TypeScript knows only that it is a text is taken: otherwise `open` above could not stand in a variable of its own. If it is no option, it fails at the first call with `input.invalid`, as in `find`, also inside `oneOf`. A `TypeError` is for what is no text at all.
- **`count()` counts every record** that the caller may see, and `sum("total")` adds up all of them. This holds only if the argument is not there at all. If it is there and is `undefined`, `null` or an empty object, it throws a `TypeError`, and so does `undefined` or `null` for a field: a filter that was forgotten must not count everything. The same holds in `not`, `some` and `none`. To say "every record" together with options, there is `all()`: `sum("fee", all(), { currency: "EUR" })`.

## Rights

- **Whoever may not read the collection gets `access.denied`, 403, and never 0.**
- **Hidden records do not count.** If 2 of 40 invoices are hidden from Ana, it is 38, and nothing says that there are more.
- **A field must be readable on every invoice that the caller may see,** the one that is added up and each one that is compared. Otherwise it is `access.field_not_readable`, 403, which names the field. Ana may see the margin on her own invoices only: a sum over all would tell her that of the others, and a sum over her own alone would be a wrong number that looks right.
- **To decide something, ask for certainty.** "No refund yet" is wrong if one is only hidden. `exists` is always certain: who may not see everything is refused. `count` and `sum` are so with `{ certain: true }` as their last argument, as in `find`.
- **Whose rights** they are is as for every other question: those of the caller, of the role in `runsAs`, and in a plugin also those of its own role.
- **With `runsAs`, let the caller choose nothing that narrows below what they may know.** A route gives the sum of all invoices that are due up to a day in the address. Eve asks for the 3rd and for the 4th, subtracts, and knows the invoice of the 4th. The guide says this where it explains `runsAs`.

## Numbers

- **`count` is a number,** and exact.
- **`sum` is a text with every digit,** also for whole numbers, because a sum may be larger than JavaScript can hold. It has as many digits after the point as the field, and a `money` has always 4, as when it is read. The database adds up, never as a `float`. To go on calculating, `Decimal.from(sum)` takes it ([RFC 34](./0034-exact-amounts-in-code.md)).
- **It adds up `integer`, `bigint`, `decimal` and `money`.** A `float` is refused with `input.invalid`, because two databases could give two sums.
- **Empty values do not count.** Over nothing at all, the sum is 0 with the digits of the field, such as `"0.00"`. `Decimal.sum` gives `"0"` there, because it knows no field. For `money` it is an empty list, or 0 in the currency that was named.
- **`money` gives one amount for each currency,** by its letters from A to Z. A currency that only hidden records have is not named. With `{ currency }`, only amounts in this one count. Something that is no currency, such as `"eur"`, is `input.invalid`, and naming a currency for a field that is no `money` throws a `TypeError`.

## At the same time

- **In a route that only reads,** all questions see the database at one moment, so the count and the sum fit together.
- **In a change,** they see what it has changed so far, and lock nothing. Two requests can both count 9 and both add the tenth. A limit such as "at most 10" needs a lock on the record they belong to, `get(project, { lock: true })` before the count, or [RFC 40](./0040-giving-out-once.md).

## What we decided

| Question                                                   | Answer                                                                                                                                                                          |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Why is a sum over nothing 0 here, and empty in `totals`?   | In code, everybody would write `?? "0"`. In `totals`, with an average beside it, "no value" is an answer of its own. So `totals` stays as it is                                 |
| Why no plain objects, such as `{ lt: ... }`, as in Prisma? | They can come out of JSON. This is the known attack on MongoDB with `{ "$ne": null }`                                                                                           |
| Averages, smallest and largest, groups?                    | `totals` of RFC 27, in code too: `data.invoice.totals({ groupBy: ["status"], totals: { sum: { sum: "total" } } })`. Two short names for what nearly every page needs are enough |
| Several numbers in one statement?                          | `totals` again. `count` and `sum` are one statement each                                                                                                                        |
| Why does `count` not stop at 10,000, as in a list?         | It is the code of the app that asks, and it needs the right number. A list for people keeps its limit                                                                           |
| Why no number that says "some are hidden"?                 | That alone would tell that they exist (S-050.3)                                                                                                                                 |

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

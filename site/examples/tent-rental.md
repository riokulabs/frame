# Tent rental, file by file

A shop rents out tents and folding chairs. A tent goes to one customer at a time, with two hours for cleaning behind it. Of ten chairs, never more than ten are out. **There is no route and no action in this app, and no code that asks whether something is free.** It is four files of JSON and one with roles.

All of it is in [`examples/tent-rental`](https://github.com/riokulabs/frame/tree/main/examples/tent-rental), with how to run its tests.

## What is rented out

A tent has a name, and a stock has a number of chairs. Nothing special stands there:

```json title="schema/tent.json"
{
  "format": 1,
  "id": "col_tent",
  "name": "tent",
  "plural": "tents",
  "scope": "workspace",
  "title": "name",
  "fields": [
    { "id": "fld_tent_name", "name": "name", "type": "string", "max": 80, "required": true, "personal": false }
  ]
}
```

```json title="schema/stock.json"
  "fields": [
    { "id": "fld_stock_name", "name": "name", "type": "string", "max": 80, "required": true, "personal": false },
    { "id": "fld_stock_chairs", "name": "chairs", "type": "integer", "min": 0, "required": true, "personal": false }
  ]
```

## A tent for one at a time

```json title="schema/booking.json"
{
  "format": 1,
  "id": "col_booking",
  "name": "booking",
  "plural": "bookings",
  "scope": "workspace",
  "takes": [{ "id": "tak_booking_tent", "thing": "tent", "during": "period", "after": 120 }],
  "fields": [
    {
      "id": "fld_booking_tent",
      "name": "tent",
      "type": "relation",
      "target": "tent",
      "required": true,
      "onDelete": "restrict",
      "personal": false
    },
    { "id": "fld_booking_period", "name": "period", "type": "period", "required": true, "personal": false },
    {
      "id": "fld_booking_status",
      "name": "status",
      "type": "state",
      "personal": false,
      "initial": "booked",
      "states": [
        { "id": "st_booked", "name": "booked", "category": "active" },
        { "id": "st_returned", "name": "returned", "category": "done" },
        { "id": "st_canceled", "name": "canceled", "category": "canceled" }
      ],
      "transitions": [
        { "action": "finish", "from": ["booked"], "to": "returned" },
        { "action": "cancel", "from": ["booked"], "to": "canceled" }
      ]
    }
  ]
}
```

The line with `takes` does the work. In words: a booking takes the `tent` in its field `tent`, `during` its `period`, and for 120 minutes `after` it.

- **Ten people who press the button at the same moment** get one yes and nine times 409 `allocation.taken`. It does not matter on which server they are.
- **`canceled` gives the tent back,** because the category of this state is `canceled`. `returned` does not: the time was used.
- **`period`** is a field with a beginning and an end. The end does not belong to it, so the next booking can begin at the same minute, or here two hours later.

[Booking something once](../data/booking.md) has the other ways to say it, such as a seat without a time.

## Some of ten chairs

```json title="schema/loan.json"
  "takes": [{ "id": "tak_loan_chairs", "thing": "stock", "of": "chairs", "amount": "chairs", "during": "period" }],
```

`of` is the number in the stock, and `amount` the number that this loan takes. If six chairs are out from the 4th to the 5th, four more can go in that time, and not five.

## Who may do what

```ts title="access/roles.ts"
/** Books for themselves, and sees no booking of anybody else. */
export const customer = defineRole("customer", {
  grants: [
    allow("tent.read"),
    allow("booking.create"),
    allow(["booking.read", "booking.cancel"], {
      where: ({ record, principal }) => record.createdBy.eq(principal.member),
    }),
  ],
});
```

A customer books, and sees and cancels only their own bookings. If the tent is taken, they hear exactly that:

```json
{
  "title": "It is taken.",
  "status": 409,
  "code": "allocation.taken",
  "fields": ["tent", "period"],
  "retry": false
}
```

It does not say who has it, or until when. The clerk has the longer role, and sees everything.

## How it is used

The addresses come from the schema:

| What         | Request                                                                        |
| ------------ | ------------------------------------------------------------------------------ |
| Book a tent  | `POST /api/v1/bookings` with `tent` and `period: { "start": "…", "end": "…" }` |
| My bookings  | `GET /api/v1/bookings`                                                         |
| Cancel       | `POST /api/v1/bookings/<id>/cancel`, with the version in `If-Match`            |
| It came back | `POST /api/v1/bookings/<id>/finish`                                            |
| Lend chairs  | `POST /api/v1/loans` with `stock`, `chairs` and `period`                       |

## The tests

The first one is the reason for this example. Ten customers ask for the same tent at once:

```ts title="tests/tents.test.ts"
test("of ten who want the same tent at the same moment, one gets it, and only that booking is saved", async () => {
  const company = await app.workspace();
  const { tent, bookings } = await shopIn(company);
  const customers = await Promise.all(Array.from({ length: 10 }, () => company.member({ roles: ["customer"] })));
  const answers = await Promise.all(
    customers.map(async (one) => {
      const answer = await one.post("/api/v1/bookings", { body: { tent, period: between(at(4), at(6)) } });
      return { status: answer.status, body: (await answer.json()) as { id?: string; code?: string } };
    }),
  );
  const [yes, ...others] = answers.toSorted((a, b) => a.status - b.status);
  assert.equal(yes?.status, 201);
  assert.deepEqual(
    others.map(({ status, body }) => [status, body.code]),
    Array(9).fill([409, "allocation.taken"]),
  );
  assert.deepEqual(
    (await bookings()).map(({ id }) => id),
    [yes.body.id],
  );
});
```

And of ten chairs, never more than ten:

```ts title="tests/tents.test.ts"
test("of ten chairs, no more than ten are out at any moment", async () => {
  const company = await app.workspace();
  const { clerk, stock } = await shopIn(company);
  const lend = async (chairs: number, start: number, end: number) =>
    heard(await clerk.post("/api/v1/loans", { body: { stock, chairs, period: between(at(start), at(end)) } }));
  assert.deepEqual(await lend(6, 4, 5), [201]);
  assert.deepEqual(await lend(5, 4, 6), taken("stock", "period", "chairs"));
  assert.deepEqual(await lend(4, 4, 6), [201]);
});
```

## The same in NestJS

You would write a query that looks for a booking that overlaps, and then save. Two requests at the same moment both find nothing, and both save. So it takes a lock on the row of the tent, or in PostgreSQL an exclusion constraint, which MariaDB does not have. For the chairs, it takes a lock and a sum over all loans at each moment of the period. And everybody who writes bookings, also an import, has to remember it.

## What it does not do

- **No price.** The [invoicing example](./invoicing.md) has amounts, rounding and invoices.
- **No list of what is free.** Somebody tries, and hears whether it is taken.

## Related

- [Booking something once](../data/booking.md) · [States](../data/states.md) · [Invoicing](./invoicing.md)

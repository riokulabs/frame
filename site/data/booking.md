# Booking something once

Two people see that the last tent is free, and both book it. One line in the schema makes sure that only one of them gets it: `takes`.

```json title="schema/tent.json"
{
  "format": 1,
  "id": "col_tent",
  "name": "tent",
  "plural": "tents",
  "scope": "workspace",
  "fields": [{ "id": "fld_tent_name", "name": "name", "type": "string", "required": true, "personal": false }]
}
```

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
        { "id": "st_canceled", "name": "canceled", "category": "canceled" }
      ],
      "transitions": [{ "action": "cancel", "from": ["booked"], "to": "canceled" }]
    }
  ]
}
```

A booking takes the tent during its period, and for 120 minutes afterwards, to clean it. There is no code for it. A second booking at the same time ends with an error, whichever way it comes: over REST, from your routes, from a job or from a plugin.

```ts title="routes/book.ts"
import { datetime, id, route } from "@unpublished/sdk";

export const book = route("POST /tents/:tent/book", {
  params: { tent: id("tent") },
  body: { from: datetime({ required: true }), to: datetime({ required: true }) },
  action: "booking.book",
  writes: ["booking"],
  handle: ({ params, body, data }) =>
    data.booking.create({ tent: params.tent, period: { start: body.from, end: body.to } }),
});
```

```ts title="access/customer.ts"
import { allow, defineRole } from "@unpublished/sdk";

export const customer = defineRole("customer", {
  grants: [allow("tent.read"), allow("booking.read"), allow("booking.book"), allow("booking.cancel")],
});
```

```json
{ "title": "It is taken.", "status": 409, "code": "allocation.taken", "fields": ["tent"] }
```

`fields` names what the caller has sent of it, and never who has the tent.

## Free again

The tent is free again as soon as the booking is

- **over,** and the minutes in `after` too,
- **canceled:** in a [state](./states.md#the-field) with the category `canceled`,
- **deleted,** or changed to another time or another tent.

Restoring a deleted booking takes the tent again, or fails if somebody else has it.

## Three kinds

**One thing.** As above. Without `during`, it is taken until the booking is deleted or canceled.

**Some of many.** Nobody cares which of ten chairs they get. `of` names the number that there are, and `amount` how many a loan takes:

```json
{ "takes": [{ "id": "tak_loan_chairs", "thing": "stock", "of": "chairs", "amount": "chairs", "during": "period" }] }
```

`of` is a field of the stock, `amount` one of the loan. Both are an `integer` with `"required": true`, and `amount` has `"min": 1` or more.

**A certain place.** For seats it matters which one it is. `value` names the field with the seat:

```json
{ "takes": [{ "id": "tak_ticket_seat", "thing": "event", "value": "seat" }] }
```

`A12` and `a12` are the same seat then.

| Key      | Default | What it is                                                |
| -------- | ------- | --------------------------------------------------------- |
| `id`     | needed  | `tak_` and a name. It belongs to this line for good       |
| `thing`  | needed  | The relation to what is taken                             |
| `during` | always  | The field with the time, of the type `period`             |
| `after`  | 0       | Minutes for which it stays taken afterwards, up to a year |
| `of`     | one     | The field of the thing that says how many there are       |
| `amount` | one     | The field that says how many are taken                    |
| `value`  | none    | The field with the place or the seat, a text or an `enum` |

A collection can have 5 such lines: a tour takes a guide and a bus.

## What to know

- **Your code cannot catch `allocation.taken`.** The framework looks at the end, at what all changes come to together. So two bookings can change places in one action. If something is taken, nothing is saved.
- **Do not look first and book then.** Between the two, somebody else can be faster. Book, and tell the person if it is taken.
- **A period without an end takes the tent for good.** `end` can be `null`. For bookings by customers, ask for an end, as the route above does.
- **A job that hears it has failed at once.** Another try would hear the same.
- **Fewer than before:** if six chairs are out and you write down that there are only five, nobody loses one. No new loan gets them until enough are back.
- **20 things at most** can be taken in one change.

## Add it to records that are there

`migrate plan` and `migrate expand` count what is given out already. If something is given out twice, `expand` stops with `migration.given_out_twice`, and names the records. Correct them, and start it again.

**While a server of the older version still runs, it can give the tent away a second time,** because it knows nothing of the line. The promise holds once [the migration is finished](./migrations.md#finish-it) with `migrate contract`.

A line keeps the fields that it names. For another field, write a new line with a new `id`. Only `after` can change at any time.

## Errors

| Status | `code`             | When                                                  | What to do                                         |
| ------ | ------------------ | ----------------------------------------------------- | -------------------------------------------------- |
| 409    | `allocation.taken` | Somebody has it at that time, or there are not enough | Offer another time. `fields` says what it is about |
| 503    | `system.busy`      | Very many want the same thing at the same moment      | Send it again: nothing was decided                 |

## Related

- [States](./states.md) · [Saving](./saving.md)
- An example that runs: [`examples/tent-rental`](https://github.com/riokulabs/frame/tree/main/examples/tent-rental)
- Reference: [Types of fields](../reference/field-types.md)

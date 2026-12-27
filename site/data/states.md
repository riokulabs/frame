# States

A state field is a status that changes only in the steps that you allow: a draft is sent, a sent offer is accepted, and never the other way round. It can also lock the record.

```json title="schema/offer.json"
{
  "format": 1,
  "id": "col_offer",
  "name": "offer",
  "plural": "offers",
  "scope": "workspace",
  "fields": [
    { "id": "fld_offer_customer", "name": "customer", "type": "string", "required": true, "personal": true },
    { "id": "fld_offer_total", "name": "total", "type": "money", "personal": false },
    { "id": "fld_offer_reason", "name": "reason", "type": "text", "personal": true },
    {
      "id": "fld_offer_status",
      "name": "status",
      "type": "state",
      "personal": false,
      "initial": "draft",
      "states": [
        { "id": "st_offer_draft", "name": "draft", "category": "new" },
        { "id": "st_offer_sent", "name": "sent", "category": "waiting" },
        { "id": "st_offer_accepted", "name": "accepted", "category": "done", "effects": ["locked"] },
        { "id": "st_offer_declined", "name": "declined", "category": "canceled", "effects": ["locked"] }
      ],
      "transitions": [
        { "action": "send", "from": ["draft"], "to": "sent", "require": ["total"], "event": "sent" },
        { "action": "accept", "from": ["sent"], "to": "accepted", "event": "accepted" },
        { "action": "decline", "from": ["sent"], "to": "declined", "require": ["reason"] },
        { "action": "reopen", "from": ["declined"], "to": "draft" }
      ]
    }
  ]
}
```

A new offer is a draft. Nobody can write the status itself: `create` and `update` do not take it.

## Take a step

Each transition is an action of its own, with its own right:

```ts title="access/seller.ts"
import { allow, defineRole } from "@unpublished/sdk";

export const seller = defineRole("seller", {
  grants: [
    allow("offer.read"),
    allow("offer.create"),
    allow("offer.update"),
    allow("offer.send"),
    allow("offer.acceptByPhone"),
    allow("offer.accept"),
    allow("offer.decline"),
  ],
});
```

**Over REST,** with nothing else to write: `POST /api/v1/offers/<id>/send`. It needs the version that you have seen, as every change does: see [Saving](./saving.md#two-people-at-once).

**In your code,** the step has the name of its action:

```ts title="routes/accept.ts"
import { id, route } from "@unpublished/sdk";

export const accept = route("POST /offers/:offer/accept-by-phone", {
  params: { offer: id("offer") },
  action: "offer.acceptByPhone",
  writes: [],
  calls: ["offer.accept"],
  async handle({ params, data }) {
    await data.offer.accept(params.offer);
  },
});
```

The step stands in `calls`, and not in `writes`. Whoever calls the route needs both rights.

**With the right to the step, they can also take it over REST, and pass by your route.** If your route does more than the step, such as sending a letter, that must not happen. Then give the route `runsAs` with a role that no person has, and only that role gets the right to the step. The [invoicing example](../examples/invoicing.md) sends its invoices in this way.

A step can take values for the fields in its `require`:

```ts
await data.offer.decline(offer, { reason: "Too expensive" });
```

**After a step,** a job can follow. The `event` of the transition gives the name:

```ts title="jobs/thank.ts"
import { id, job, on } from "@unpublished/sdk";

export const thank = job("offer.thank", {
  input: { offer: id("offer", { required: true }) },
  async run({ input, data }) {
    const { customer } = await data.offer.get(input.offer);
    console.log(`Thank you, ${customer}!`);
  },
});

export const afterAccept = on("offer.accepted", ({ event, later }) => {
  later(thank, { offer: event.record });
});
```

## Lock a record

In a state with `"effects": ["locked"]`, nobody can change or delete the record: 409 `data.locked`. That holds for REST, your own code and jobs. Only a step out of that state is possible, such as `reopen` above. A state without such a step locks for good.

## The field

| Key           | Default           | What it is                                         |
| ------------- | ----------------- | -------------------------------------------------- |
| `initial`     | needed            | The state of a new record                          |
| `states`      | needed            | At least one, see below                            |
| `transitions` | needed            | The steps, see below. `[]` for none                |
| `personal`    | treated as `true` | As for [every field](./collections.md#every-field) |

It takes no `required` and no `default`: it always has a value.

| A state has | Default | What it is                                                                            |
| ----------- | ------- | ------------------------------------------------------------------------------------- |
| `id`        | needed  | `st_` and a name. It never changes, so you can rename the state                       |
| `name`      | needed  | Letters and digits, beginning with a small one: `inWork`, and not `in work`           |
| `category`  | needed  | What it means, whatever its name is: `new`, `active`, `waiting`, `done` or `canceled` |
| `effects`   | none    | `["locked"]`. The words `live` and `archived` are taken too, and do nothing yet       |

`canceled` means something for a [booking](./booking.md): the thing is free again.

| A transition has | Default | What it is                                                                                                 |
| ---------------- | ------- | ---------------------------------------------------------------------------------------------------------- |
| `action`         | needed  | The name of the step. Not `create`, `update`, `delete`, `restore`, `get`, `find` or another word of `data` |
| `from`           | needed  | The states in which it is possible                                                                         |
| `to`             | needed  | The state afterwards                                                                                       |
| `require`        | none    | Fields that need a value then                                                                              |
| `event`          | none    | The name of an event, for `on("offer.sent", …)`                                                            |

## Errors

| Status | `code`              | When                                                                                  |
| ------ | ------------------- | ------------------------------------------------------------------------------------- |
| 409    | `state.not_allowed` | The record is in another state. The message names those in which the step is possible |
| 409    | `data.locked`       | The state locks the record                                                            |
| 422    | `input.invalid`     | A field in `require` is empty                                                         |
| 403    | `access.denied`     | No role allows this step                                                              |

At the start, `action.forbidden_write` names an action with a state in its `writes`. Put the step into `calls`.

## When an `enum` is enough

Take an `enum` if every value may follow every other one, such as a priority. Take a state as soon as somebody should not be able to go back, or if a step needs a right of its own.

## Related

- [Saving](./saving.md) · [Booking something once](./booking.md)
- [Jobs](../core/jobs.md#after-an-event): what follows a step
- Reference: [Types of fields](../reference/field-types.md)

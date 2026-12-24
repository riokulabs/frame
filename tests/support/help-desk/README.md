# Try the help desk over HTTP

This starts the help desk of the guides on your own computer. Its records are only in memory: when you stop it, they are gone. Its people are made up, so it is for trying alone.

In the folder of the repository, after `node --run build`:

```sh
node tests/support/help-desk/start.ts
```

```text
The help desk answers at http://127.0.0.1:3000. Stop it with Ctrl+C.
Ana works there:   Authorization: Bearer ana
Tom is a customer: Authorization: Bearer tom
```

Below that stands a link for a browser. You do not need it here. Leave the help desk running, and open a second terminal:

```sh
API=http://127.0.0.1:3000/api/v1
```

## Open a ticket

Ana opens one for Mia, the only customer so far:

```sh
curl -i "$API/tickets" -H "Authorization: Bearer ana" -H "Content-Type: application/json" \
  -d '{ "subject": "The door does not close", "priority": "high", "requester": "0198c5a0-7c1e-7a35-9d55-3f0c2b6a1e10" }'
```

The answer, without the headers that every answer has:

```text
HTTP/1.1 201 Created
content-type: application/json
etag: "1"
location: /api/v1/tickets/01a2a404-ebe0-7b5e-b635-2b1f695ef955

{"id":"01a2a404-ebe0-7b5e-b635-2b1f695ef955","version":1}
```

Nobody wrote this address. It follows from the schema file of the ticket: `POST` to its `plural` runs `ticket.create`. Your ID is another one.

## Run an action of your own

`customer.register` is written in code, in `tests/fixtures/guide-actions/actions/register.ts`. It gives nothing back, so the answer is empty:

```sh
curl -i "$API/customers/register" -H "Authorization: Bearer ana" -H "Content-Type: application/json" \
  -d '{ "name": "Leo", "email": "Leo@Example.com" }'
```

```text
HTTP/1.1 204 No Content
```

## Read tickets

`GET` at the address from `location` gives the one ticket. Without the ID, you get the list. A filter stands behind the `?`:

```sh
curl -i -g "$API/tickets?filter[priority]=low" -H "Authorization: Bearer ana"
```

No ticket has a low priority yet, so `records` is empty. Now ask as Tom, for all tickets:

```sh
curl -i "$API/tickets" -H "Authorization: Bearer tom"
```

He gets only the ticket that he opened himself. It was there from the start. `restricted` names what he may not see in it, and he may not read customers:

```json
{
  "records": [
    {
      "id": "0198c5a0-7c1e-7a35-9d55-3f0c2b6a1e20",
      "version": 1,
      "subject": "The light is broken",
      "requester": { "unavailable": true },
      "resolution": null,
      "status": "open",
      "restricted": ["priority"]
    }
  ],
  "more": false
}
```

| Tom asks for                   | Answer                          | Why                                                        |
| ------------------------------ | ------------------------------- | ---------------------------------------------------------- |
| A ticket of Ana, by its ID     | 404 `data.not_found`            | It is the same as for an ID that nobody has                |
| `tickets?filter[priority]=low` | 403 `access.field_not_readable` | The answer would tell him the priority that he may not see |
| `customers`                    | 403 `access.denied`             | No role of Tom allows it                                   |

## Change and close a ticket

`PATCH` changes only what you name. `If-Match` holds the version that you saw, so nobody overwrites what they did not see. Ana changes the ticket of Tom:

```sh
TICKET=$API/tickets/0198c5a0-7c1e-7a35-9d55-3f0c2b6a1e20
curl -i -X PATCH "$TICKET" -H "Authorization: Bearer ana" -H "Content-Type: application/json" \
  -H 'If-Match: "1"' -d '{ "priority": "low" }'
```

```text
HTTP/1.1 200 OK
content-type: application/json
etag: "2"

{"id":"0198c5a0-7c1e-7a35-9d55-3f0c2b6a1e20","version":2}
```

`etag` is what the next change needs. Send the same request again, and you get 412. `current` says what changed since version 1:

```json
{
  "title": "The record changed after you read it.",
  "status": 412,
  "code": "data.version_conflict",
  "fix": "Read the record again, and send your change with the version that it has now.",
  "request": "21975e00d71ac25c390d7640935bebc5",
  "retry": false,
  "current": { "version": 2, "changed": ["priority"] }
}
```

The schema file of the ticket has a transition `close`, so there is an address for it. It asks for a `resolution`:

```sh
curl -i "$TICKET/close" -H "Authorization: Bearer ana" -H "Content-Type: application/json" \
  -H 'If-Match: "2"' -d '{ "resolution": "A new bulb" }'
```

```text
HTTP/1.1 200 OK
content-type: application/json
etag: "3"

{"id":"0198c5a0-7c1e-7a35-9d55-3f0c2b6a1e20","version":3,"status":"closed"}
```

| Then                                           | Answer                                 | Why                                               |
| ---------------------------------------------- | -------------------------------------- | ------------------------------------------------- |
| Ana changes it, with `If-Match: "3"`           | 409 `data.locked`                      | Its state `closed` locks it                       |
| Tom sends `{}` to `$TICKET/reopen`, with `"3"` | 200, and `"status":"open"`             | It is his own ticket                              |
| Tom does so with a ticket of Ana               | 404 `data.not_found`                   | It is the same as for an ID that nobody has       |
| Tom changes his own                            | 403 `access.denied`                    | No role of Tom allows it                          |
| Ana leaves `If-Match` out                      | 428 `data.version_required`            | Nobody knows which version she saw                |
| Ana closes a ticket without a `resolution`     | 422 `input.invalid`, with `resolution` | The transition asks for it, and it is still empty |

## Be refused

Send the very first request again, which opened a ticket, and change one thing each time:

| Change                                           | Answer                                | Why                                |
| ------------------------------------------------ | ------------------------------------- | ---------------------------------- |
| `Bearer tom`                                     | 403 `access.denied`                   | No role of Tom allows it           |
| `"priority": "urgent"`, and no `requester`       | 422 `input.invalid`, with both fields | Both mistakes at once              |
| The last digit of `requester`                    | 404 `data.not_found`                  | There is no such customer          |
| `$API/ticket`                                    | 404 `request.unknown_address`         | It is `tickets`                    |
| `"subject"` twice                                | 400 `request.invalid`, with the place | Nobody can tell which one is meant |
| No `Authorization`, or `Bearer` and a wrong name | 200, and only the word `ready`        | See below                          |

Each refusal has the same form. `fix` says what to do now. `faults` says what would have been right, and stands only where it helps:

```json
{
  "title": "The input does not fit the action.",
  "status": 422,
  "code": "input.invalid",
  "fix": "Correct what `faults` or the message names, and send it again.",
  "request": "ce5a507c93d982b1606aa436cb26d51e",
  "retry": false,
  "fields": ["priority", "requester"],
  "faults": [
    { "field": "priority", "expected": "one of these: \"low\", \"normal\", \"high\"" },
    { "field": "requester", "expected": "a value" }
  ]
}
```

The help desk runs in development. There, whoever is not known and has not opened the link hears only whether the app is ready, whatever they ask for. No ticket was opened. In production, the answer is 401 `auth.required`.

## What it cannot do yet

- **Sort, count or turn the page.** These records in memory only filter: anything else gives 500, and the window of the help desk says why.
- **Repeat safely.** With `Idempotency-Key`, you get the same code: "The framework cannot do this yet: a request with a key."
- **Keep anything** after it stops.

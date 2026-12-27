<!-- A test sends the requests on this page, so review a change here like code. -->

# Call your app over REST

> **There is a newer page about this:** [REST](../../site/programs/rest.md).

Another program can use your app over HTTP: a website, a script, or the software of a partner. You write no route for that. Each action has its address already, and it follows from your schema files.

This page is for whoever writes that other program. It uses `curl`, which sends one request from the terminal. Any language can do the same. A test sends each request on this page and compares the answers, so it stays true.

## What does not work yet

- **This page uses a help desk that is there already.** It has two made-up people, and keeps its records in memory: when you stop it, they are gone. An app of your own answers at the same addresses, and [Start the help desk](../../tests/support/first-start/README.md) shows one with a database.
- **Tokens for programs.** The words `ana` and `tom` work only in this help desk. In an app of your own, a person signs in and the cookie says who asks, as that page shows. A member who may do it makes a token for a program with `POST /api/v1/core/token/create`, and [the page about roles](who-may-do-what.md#5-give-a-role-in-an-app-that-runs) says what that needs.
- **This page leaves out how to change and close a record.** Both work, here and in an app of your own. [The page of this help desk](../../tests/support/help-desk/README.md#change-and-close-a-ticket) shows how.
- **Deleting a record.** Only this help desk cannot do it. An app of your own answers `DELETE /tickets/<ID>` with 200 and `{ "id": "…" }`.
- **Counting, sorting, the next page, and related records.** This help desk answers 500. An app of your own can do all four, and it also sorts by a text, such as `subject`.

- **What happened to a record.** This help desk keeps no history. An app of your own answers `GET /tickets/<ID>/.history`: `entries` has the changes with the newest first, each with `at`, `action`, `by` and the old and new value of each field. It takes `limit`, up to 100, and `before`. If there is more, the header `Link` has the address of the next page. [The page about roles](who-may-do-what.md#what-a-record-was-before) says who may read it.

## Before you begin

You need a clone of the framework, installed and built, as in [Describe your data](./describe-your-data.md#before-you-begin). The commands are for the shell of Linux and macOS. In the folder `frame`:

```sh
node tests/support/help-desk/start.ts
```

Leave it running, and open a second terminal. Give the first part of all addresses a name there:

```sh
API=http://127.0.0.1:3000/api/v1
```

## 1. Run an action

Open a ticket for Mia, who is a customer already:

```sh
curl -i "$API/tickets" \
  -H "Authorization: Bearer ana" \
  -H "Content-Type: application/json" \
  -d '{ "subject": "The door does not close", "priority": "high", "requester": "0198c5a0-7c1e-7a35-9d55-3f0c2b6a1e10" }'
```

Here is the answer, without the headers that every answer has:

```text
HTTP/1.1 201 Created
content-type: application/json
etag: "1"
location: /api/v1/tickets/01a2a45a-1b71-74e5-a504-07a7deed184b

{"id":"01a2a45a-1b71-74e5-a504-07a7deed184b","version":1}
```

This ran the action `ticket.create`. The new ticket has an ID, and yours is another one. `location` is its address, and `version` counts its changes. The body that you send is the input of the action, always as JSON and with the header `Content-Type`.

## 2. Work out the address of an action

The address follows from the name of the action and from the `plural` in the schema file:

| Action                                                     | Request                      |
| ---------------------------------------------------------- | ---------------------------- |
| `ticket.create`                                            | `POST /tickets`              |
| `ticket.update`                                            | `PATCH /tickets/<ID>`        |
| `ticket.delete`                                            | `DELETE /tickets/<ID>`       |
| `ticket.restore`                                           | `POST /tickets/<ID>/restore` |
| `ticket.close`, or any other on one ticket                 | `POST /tickets/<ID>/close`   |
| `customer.register`, which takes no customer that is there | `POST /customers/register`   |
| `csat.answer.create`, of a plugin with the key `csat`      | `POST /csat/answers`         |

An action of your own is no different. This one is from [Write and run an action](./write-an-action.md):

```sh
curl -i "$API/customers/register" \
  -H "Authorization: Bearer ana" \
  -H "Content-Type: application/json" \
  -d '{ "name": "Leo", "email": "Leo@Example.com" }'
```

```text
HTTP/1.1 204 No Content
```

It worked, and has nothing to say: its `output` is empty.

## 3. Say who asks

Each request comes from somebody, and the roles of that person decide what it may do. The header `Authorization` has the word `Bearer` and a token. In this help desk, `ana` works at the desk and `tom` is a customer. Real tokens are long secrets: keep them out of your code and out of Git.

No role of Tom lets him open a ticket:

```sh
curl "$API/tickets" \
  -H "Authorization: Bearer tom" \
  -H "Content-Type: application/json" \
  -d '{ "subject": "The window is stuck", "requester": "0198c5a0-7c1e-7a35-9d55-3f0c2b6a1e10" }'
```

```json
{
  "title": "You may not do this.",
  "status": 403,
  "code": "access.denied",
  "fix": "Ask whoever manages the roles for the right to do this.",
  "request": "41bbb767222456728640af5e0e10bdad",
  "retry": false
}
```

[Say who may do what](./who-may-do-what.md) shows how an app gives such rights.

**Do you get only the word `ready`?** Then the token is missing or wrong. This help desk runs in development, and there somebody unknown hears nothing else, with status 200. In production, the answer is 401 `auth.required`.

## 4. Read one ticket

`GET` with the ID gives the ticket. This one was there from the start:

```sh
curl -i "$API/tickets/0198c5a0-7c1e-7a35-9d55-3f0c2b6a1e20" -H "Authorization: Bearer ana"
```

```text
HTTP/1.1 200 OK
content-type: application/json
etag: "1"

{"id":"0198c5a0-7c1e-7a35-9d55-3f0c2b6a1e20","version":1,"subject":"The light is broken","priority":"high","requester":"0198c5a0-7c1e-7a35-9d55-3f0c2b6a1e10","resolution":null,"status":"open"}
```

Everybody gets what they may read, and no more. The same ticket for Tom, who opened it:

```sh
curl "$API/tickets/0198c5a0-7c1e-7a35-9d55-3f0c2b6a1e20" -H "Authorization: Bearer tom"
```

```json
{
  "id": "0198c5a0-7c1e-7a35-9d55-3f0c2b6a1e20",
  "version": 1,
  "subject": "The light is broken",
  "requester": { "unavailable": true },
  "resolution": null,
  "status": "open",
  "restricted": ["priority"]
}
```

- **`restricted`** names the fields that he may not see. So your program can tell "hidden" from "empty", which is `null`.
- **`{ "unavailable": true }`** stands in place of a record that he may not see, here the customer.

If he asks for a ticket of somebody else, he gets 404 `data.not_found`, as for an ID that nobody has. So he does not learn that it exists.

## 5. Find tickets

Without an ID you get a list. Behind the `?` you can filter it, name the fields that you need, and say how many you want at most:

```sh
curl -g "$API/tickets?filter[priority]=high&filter[status]=closed&select=subject,status&limit=10" -H "Authorization: Bearer ana"
```

```json
{ "records": [], "more": false }
```

No ticket with a high priority is closed yet. A record must fit all filters. `more` says whether there are others beyond the `limit`. Keep the `-g`: without it, `curl` takes the brackets for something of its own and sends nothing.

Tom may ask as well, and the list has only his ticket:

```sh
curl "$API/tickets?select=subject" -H "Authorization: Bearer tom"
```

```json
{
  "records": [{ "id": "0198c5a0-7c1e-7a35-9d55-3f0c2b6a1e20", "version": 1, "subject": "The light is broken" }],
  "more": false
}
```

**A field about a person cannot stand in an address,** because servers keep addresses in their logs. In the help desk, `subject` has `"personal": true` in its schema file. For such a field, and for anything with "or", send the question as a document to `.query`:

```sh
curl "$API/tickets/.query" \
  -H "Authorization: Bearer ana" \
  -H "Content-Type: application/json" \
  -d '{ "where": { "field": "subject", "op": "istartsWith", "value": "the light" }, "select": ["subject"] }'
```

```json
{
  "records": [{ "id": "0198c5a0-7c1e-7a35-9d55-3f0c2b6a1e20", "version": 1, "subject": "The light is broken" }],
  "more": false
}
```

`istartsWith` finds the start of a text, and capital letters and accents do not count. To find a word anywhere in it, there is `contains`. Alone it would look into every ticket, so it gives 422 `data.query_too_large`. It needs a comparison beside it, under `and`, that narrows the list: `eq` with a relation such as `requester`, or one with a field that comes first in an index.

## 6. Read an error

Every error has the form that Tom saw in step 3. Here are two mistakes in one request: a priority that does not exist, and no customer.

```sh
curl "$API/tickets" \
  -H "Authorization: Bearer ana" \
  -H "Content-Type: application/json" \
  -d '{ "subject": "The window is stuck", "priority": "urgent" }'
```

```json
{
  "title": "The input does not fit the action.",
  "status": 422,
  "code": "input.invalid",
  "fix": "Correct what `faults` or the message names, and send it again.",
  "request": "811a72a6baaa6c18964cb9015a56ba36",
  "retry": false,
  "fields": ["priority", "requester"],
  "faults": [
    { "field": "priority", "expected": "one of these: \"low\", \"normal\", \"high\"" },
    { "field": "requester", "expected": "a value" }
  ]
}
```

| Part      | What it is for                                                                               |
| --------- | -------------------------------------------------------------------------------------------- |
| `code`    | Let your program decide by this one, and not by the `title`, whose words can change          |
| `status`  | The status of the answer once more                                                           |
| `title`   | A sentence for people                                                                        |
| `fix`     | What to do now, as a sentence for people. Some errors have none                              |
| `fields`  | The fields that it is about, if there are any                                                |
| `faults`  | What would have been right, for each field. It never repeats what you sent                   |
| `retry`   | Whether the same request can work later. With `false`, change something before you try again |
| `request` | The number of this request. Whoever runs the app finds it in the log                         |

These are the errors that you meet first:

| Code                        | Status | What happened, and what to do                                                                        |
| --------------------------- | ------ | ---------------------------------------------------------------------------------------------------- |
| `request.invalid`           | 400    | The request cannot be read. Often `Content-Type` is missing, or the JSON has a mistake               |
| `access.denied`             | 403    | No role of this person allows it                                                                     |
| `access.field_not_readable` | 403    | A filter names a field that this person may not see everywhere. Its answer would tell them the value |
| `request.unknown_address`   | 404    | There is no such address. Is it the plural, `tickets`?                                               |
| `data.not_found`            | 404    | There is no such record, or this person may not see it. The two look the same on purpose             |
| `request.wrong_method`      | 405    | The address exists, but not with this method. The header `allow` names those it takes                |
| `input.invalid`             | 422    | The input does not fit the action. `faults` says why                                                 |

## Where to read on

[Write your first route](./your-first-route.md) says how to add to one of these addresses, to replace it, or to close it.

[RFC 37](../rfcs/0037-rest-and-its-description.md) has all rules for addresses and answers, and [RFC 36](../rfcs/0036-answering-requests.md) has what holds for every way to call an app. Both also describe what is not built yet.

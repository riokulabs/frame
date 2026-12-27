# Errors

You write no code for errors in most routes. What the caller did wrong is refused before your code begins, and what your code throws becomes a 500 that says nothing of its inside.

Every error has the same form:

```json
{
  "title": "The input does not fit the action.",
  "status": 422,
  "code": "input.invalid",
  "fix": "Correct what `faults` or the message names, and send it again.",
  "request": "9306e7b0787b3f5372322652477fbade",
  "retry": false,
  "fields": ["due"],
  "faults": [{ "field": "due", "expected": "a value" }]
}
```

| Part               | What it is                                                                       |
| ------------------ | -------------------------------------------------------------------------------- |
| `title`            | A sentence about what happened                                                   |
| `status`           | The status of HTTP                                                               |
| `code`             | The name of the error. It is what a program should look at, and not `title`      |
| `fix`              | What the caller can do                                                           |
| `request`          | The number of the request. The same stands in the window of `dev` and in the log |
| `retry`            | Whether the same request can succeed a little later                              |
| `fields`, `faults` | The fields that are wrong, and what was expected. Only where it is about fields  |

The type is `application/problem+json`, a [standard](https://www.rfc-editor.org/rfc/rfc9457) that many clients know. [Routes](../core/routes.md#errors) has the most frequent codes.

## Say no

If a request is right but not possible now, call `refuse` with a sentence for the caller:

```ts title="routes/extend.ts"
import { date, id, refuse, route } from "@unpublished/sdk";

export const extend = route("POST /invoices/:invoice/extend", {
  params: { invoice: id("invoice") },
  body: { due: date({ required: true }) },
  action: "invoice.extend",
  writes: ["invoice.due"],
  async handle({ params, body, data }) {
    const { status } = await data.invoice.get(params.invoice);
    if (status === "paid") {
      refuse("This invoice is paid already.");
    }
    await data.invoice.update(params.invoice, { due: body.due });
  },
});
```

```ts title="access/accountant.ts"
import { allow, defineRole } from "@unpublished/sdk";

export const accountant = defineRole("accountant", {
  grants: [allow("invoice.read"), allow("invoice.create"), allow("invoice.update"), allow("invoice.extend")],
});
```

```json
{ "title": "This invoice is paid already.", "status": 409, "code": "action.refused" }
```

- **It ends your code there,** as `throw` does, and nothing is saved.
- **It works everywhere:** in a route, a [service](../core/services.md), an [action](../core/actions.md) and a [hook](../core/hooks.md).
- **The sentence reaches the caller as it is,** up to 200 characters. So put nothing into it that they may not know.

For another status or more values, return an answer of your own: `reply({ reason: "…" }, { status: 402 })`. A status from 400 on saves nothing either.

## What you need not check

| Case                                  | The caller gets                               |
| ------------------------------------- | --------------------------------------------- |
| A value has the wrong form            | 422 `input.invalid`                           |
| Nobody is signed in                   | 401 `auth.required`                           |
| They lack the right                   | 403 `access.denied`                           |
| `data.invoice.get` finds nothing      | 404 `data.not_found`                          |
| The record belongs to another company | The same 404, so nobody learns that it exists |
| Somebody else was faster              | 412 `data.version_conflict`                   |
| A `unique` value is taken             | 409 `data.conflict`                           |

So there is no `if (!invoice) throw new NotFoundException()`.

## An error in your code

The caller gets 500 with a number, and never the text of the error or a line of your code:

```json
{
  "title": "Something went wrong in the app.",
  "status": 500,
  "code": "system.unexpected",
  "fix": "Give the number in `request` to whoever runs the app. They find the reason with it.",
  "request": "8b598de7d19d3a9ecb55b3f73659cf67",
  "retry": false
}
```

In a route with `writes`, the code is `action.failed`, and nothing was saved.

You find the reason with the number:

| Where                                     | It shows                                                                       |
| ----------------------------------------- | ------------------------------------------------------------------------------ |
| In the window of [`dev`](./developing.md) | The file, the line and the text of the error                                   |
| In the log of a server                    | The file and the line. Not the text, because it can hold what a customer typed |

```json
{
  "time": "2026-12-27T10:17:58.576Z",
  "level": "error",
  "event": "system.unexpected",
  "release": "0.1.0",
  "request": "1ac6ada0dab7a30cc48f75303550b977",
  "route": "GET /report",
  "error": { "at": ["routes/report.ts:3:20"] }
}
```

## Catch an error

Catch what you can do something about, such as a server that does not answer. Give the rest on:

```ts title="routes/rate.ts"
import { reply, route } from "@unpublished/sdk";

export const rate = route("GET /rate", {
  async handle() {
    try {
      const answer = await fetch("https://rates.example.com/eur", { signal: AbortSignal.timeout(2000) });
      return { rate: await answer.text() };
    } catch {
      return reply({ title: "The rates are not there right now." }, { status: 503 });
    }
  },
});
```

**Do not forget `await`.** An error in a promise that nobody waits for reaches no caller. In a route with `writes`, the change fails for that reason. Elsewhere the caller hears that all is well, and the window of `dev` and the log have `app.not_awaited` with the place. In a test, it makes the test fail. That holds for a question to `data` too, also if it is refused only after the answer. Let your editor warn of a promise without `await`, then it does not come that far.

## Coming from NestJS

| NestJS                                      | Here                                           |
| ------------------------------------------- | ---------------------------------------------- |
| `throw new ConflictException("…")`          | `refuse("…")`                                  |
| `throw new HttpException(body, 402)`        | `return reply(body, { status: 402 })`          |
| `NotFoundException`, `ForbiddenException`   | Nothing. `data` does it                        |
| `ValidationPipe`, `BadRequestException`     | Nothing. `params`, `query` and `body` do it    |
| An exception filter                         | Nothing. All errors have one form              |
| `Logger.error(error.stack)` in each `catch` | Nothing. What nobody catches stands in the log |

## Related

- [Routes](../core/routes.md#errors): the codes · [Jobs](../core/jobs.md#errors-and-retries): what happens after an error in a job
- [Saving](../data/saving.md#errors): the errors of a change
- [When something goes wrong](../online/when-something-goes-wrong.md): from what you see to the reason

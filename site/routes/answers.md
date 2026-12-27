# Pages, files and redirects

What a route returns is its answer. For a value, a text or nothing, [Routes](../core/routes.md#answers) says enough. This page is about everything else.

## A page

```ts title="routes/list-page.ts"
import { html, route } from "@unpublished/sdk";

export const listPage = route("GET /pages/invoices", {
  async handle({ data }) {
    const { records } = await data.invoice.find({ sort: ["due"], limit: 50 });
    const rows = records.map(({ customer, due }) => html`<li>${customer}, due ${due}</li>`);
    return html`<!doctype html>
      <title>Invoices</title>
      <ul>
        ${rows}
      </ul>`;
  },
});
```

- **Every value is escaped,** also in an attribute with quotation marks: `` html`<a title="${customer}">` ``. A customer who is called `<script>` harms nobody.
- **Another `html` stays as it is,** and a list is written one after another. `undefined` and `null` give nothing.
- **No script runs in it.** The app sends a `Content-Security-Policy` that forbids that. To allow yours, send that header yourself with `reply`.
- **A link** to another page of the app needs [`linkTo`](../data/companies.md#in-your-code), so that it also works with several companies.

For a large user interface, take a framework in the browser and let your routes answer with JSON.

## Another status, more headers

```ts title="routes/with-headers.ts"
import { id, reply, route } from "@unpublished/sdk";

export const summary = route("GET /invoices/:invoice/summary", {
  params: { invoice: id("invoice") },
  async handle({ params, data }) {
    const { customer, status } = await data.invoice.get(params.invoice);
    return reply({ customer, status }, { status: 200, headers: { "x-invoice-status": status ?? "open" } });
  },
});
```

`reply(value, { status, headers })` sends the value as always. In a route with `writes`, a status from 400 on saves nothing.

**Answers are not kept by the browser:** each has `Cache-Control: no-store`. For something that may be kept, say so: `"cache-control": "public, max-age=3600"`. Do that only for what everybody may see.

## A file

A text with a type and a name:

```ts
return reply(lines.join("\n"), {
  headers: {
    "content-type": "text/csv; charset=utf-8",
    "content-disposition": 'attachment; filename="invoices.csv"',
  },
});
```

Bytes and large files go out as a `Response`, a piece at a time. So a list of a million lines is never in memory as a whole:

```ts title="routes/large.ts"
import { route } from "@unpublished/sdk";

export const large = route("GET /exports/all.csv", {
  handle({ data }) {
    async function* lines() {
      yield "customer,due\n";
      for await (const { customer, due } of data.invoice.each({ sort: ["due"] })) {
        yield `"${customer.replaceAll('"', '""')}",${due}\n`;
      }
    }
    const all = lines();
    const bytes = new TextEncoder();
    const body = new ReadableStream({
      async pull(stream) {
        const { done, value } = await all.next();
        if (done) {
          stream.close();
        } else {
          stream.enqueue(bytes.encode(value));
        }
      },
      async cancel() {
        await all.return(); // The caller is gone, so nothing more is read.
      },
    });
    return new Response(body, { headers: { "content-type": "text/csv; charset=utf-8" } });
  },
});
```

If something fails in the middle, the connection breaks off, and the caller sees that the file is not complete. The status is on its way by then.

A `Response` is not possible in a route with `writes`: it could still fail after the change is saved.

## Send somebody elsewhere

```ts title="routes/latest.ts"
import { redirect, route } from "@unpublished/sdk";

export const latest = route("GET /invoices/latest", {
  async handle({ data }) {
    const [invoice] = (await data.invoice.find({ sort: ["-createdAt"], limit: 1 })).records;
    return invoice ? redirect(`/invoices/${invoice.id}/summary`) : "There is no invoice yet.";
  },
});
```

| You write                                                  | Then                                                                |
| ---------------------------------------------------------- | ------------------------------------------------------------------- |
| `redirect("/invoices/7")`                                  | 303. The browser asks for this path with `GET`, in the same company |
| `redirect("/invoices/7", { status: 301 })`                 | Also 302, 307 and 308                                               |
| `redirect("https://pay.example.com/7", { outside: true })` | Another website                                                     |

**Without `outside`, only a path of the app is possible.** So an address that somebody has put into a link, such as `?next=https://evil.example.com`, leads nowhere. Never use `outside` for one that came with the request.

## Hand on the answer of another server

`return fetch("https://rates.example.com/today")` sends its status, its body and the headers about the body. Its cookies stay behind. For other headers, make a `Response` of your own.

## Errors

If a route returns what cannot be sent, such as a function or a redirect to nowhere, the caller gets 500, and the log names the place. With `writes`, nothing was saved then.

## Coming from NestJS

| NestJS                                | Here                                     |
| ------------------------------------- | ---------------------------------------- |
| `@Render("invoices")` with Handlebars | `` html`…` ``                            |
| `StreamableFile`                      | `new Response(stream)`                   |
| `@HttpCode(201)`, `@Header("…")`      | `reply(value, { status: 201, headers })` |
| `@Redirect()`, `res.redirect(…)`      | `return redirect("/…")`                  |
| `@Res() res`                          | Nothing. The answer is what you return   |

## Related

- [Routes](../core/routes.md#answers) · [Live updates](../core/routes.md#live-updates)

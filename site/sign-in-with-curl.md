# Sign in with curl

An app can sign people in, but it brings no pages for that. Until you have your own, `curl` is enough to try your app as somebody with a role. This goes on where [Getting started](./getting-started.md) ends, with `dev` running in another terminal.

Take the link that `dev` shows, and sign up:

```sh
LINK=http://localhost:3000/.try/your-link-has-other-letters
APP=http://localhost:3000
curl --silent --output /dev/null --cookie-jar .env.cookies "$LINK"
curl --silent --cookie .env.cookies "$APP/.auth/sign-up" --json '{ "address": "ana@example.com" }'
```

In development no mail is sent. The code stands where the app runs. Choose a password with it, and give yourself the role:

```sh
CODE=the-code-that-the-app-shows
curl --silent --cookie .env.cookies --cookie-jar .env.cookies "$APP/.auth/finish" --json "{ \"link\": \"$CODE\", \"password\": \"choose-your-own-password\" }"
npx fw-dev member add --address=ana@example.com --roles=accountant
```

`finish` has signed Ana in. Now add an invoice, and ask your route:

```sh
curl --silent --cookie .env.cookies --header "Origin: $APP" "$APP/api/v1/invoices" --json '{ "customer": "Harbor", "email": "harbor@example.com", "total": { "amount": "120.00", "currency": "EUR" }, "due": "2026-02-01" }'
curl --silent --cookie .env.cookies "$APP/invoices/unpaid"
```

```json
{ "count": 1, "total": { "amount": "120.0000", "currency": "EUR" } }
```

The file `.env.cookies` holds what a browser would keep. Git ignores it, as it does every file that begins with `.env.`.

**After a new start of `dev`,** there is another link. Open that with the first three lines above, and sign in with the password:

```sh
curl --silent --cookie .env.cookies --cookie-jar .env.cookies "$APP/.auth/sign-in" --json '{ "address": "ana@example.com", "password": "choose-your-own-password" }'
```

## If something goes wrong

| You see                        | What to do                                                                        |
| ------------------------------ | --------------------------------------------------------------------------------- |
| `ready` in place of the answer | Open the link that `dev` shows now, as above                                      |
| `401 auth.required`            | Sign in, or send the cookies: `--cookie .env.cookies`                             |
| `403 auth.cross_site`          | A request that changes something needs the header `Origin`, as a browser sends it |
| `403 access.denied`            | Your member has no role that allows it: `npx fw-dev member add …`                 |

## Next

- [Routes](./core/routes.md#who-may-call-it): who may call them
- [REST](./programs/rest.md): the other addresses that your app has already

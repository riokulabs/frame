# Signing up and in

Every app has accounts with an address and a password. The plugin `@unpublished/auth-better` in `app.config.json` brings them, and `create` has put it there. You write no route for it, no hash and no session.

**It works only in development today.** On a server, these addresses give 404: see [what is not there yet](../not-there-yet.md#you-cannot-go-live-with-it). There are no pages either, so [your own page](../programs/web-pages.md) sends the requests:

| Address, with `POST`  | You send              | What happens                                                                           |
| --------------------- | --------------------- | -------------------------------------------------------------------------------------- |
| `/.auth/sign-up`      | `address`             | A code is on its way to this address. In development, it stands in the window of `dev` |
| `/.auth/link`         | `link`                | Says what the code is for: `for` and `address`. It uses nothing up                     |
| `/.auth/finish`       | `link`, `password`    | Makes the account, or sets the new password, and signs in                              |
| `/.auth/sign-in`      | `address`, `password` | Signs in                                                                               |
| `/.auth/sign-out`     | nothing               | Signs out                                                                              |
| `/.auth/new-password` | `address`             | A code for a new password is on its way                                                |

One more, `GET /.auth/me`, says [who is signed in](#who-is-signed-in).

## Sign up

In a page of your app:

```js
const send = async (address, body) => {
  const answer = await fetch(address, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const read = await answer.json();
  if (!answer.ok) {
    throw new Error(read.title);
  }
  return read.data;
};

await send("/.auth/sign-up", { address: "ana@example.com" });
// Ana gets a code, and types it in together with a password.
await send("/.auth/finish", { link: code, password });
```

After `finish`, the browser has a cookie, and every request that follows comes from Ana. There is no account before that: whoever only types the address of somebody else changes nothing for them.

**A new account may do nothing.** Somebody has to [make it a member](./members.md), unless you let everybody in with a role:

| Setting                   | Default | What it does                                                                                               |
| ------------------------- | ------- | ---------------------------------------------------------------------------------------------------------- |
| `APP__CORE__SIGN_UP`      | `false` | `true` lets strangers sign up. `create` writes that for development                                        |
| `APP__CORE__SIGN_UP_ROLE` | none    | The role of everybody who signs up, such as `customer`. Not with [several companies](../data/companies.md) |

With such a role, somebody whom you have shut out can come back with another address.

## Sign in and out

```js
await send("/.auth/sign-in", { address: "ana@example.com", password });
await send("/.auth/sign-out", {});
```

- **It lasts for 30 days,** and ends earlier with `sign-out` or a new password.
- **Every request asks the database** who it is. So whoever signs out is out at once, on each server.
- **The cookie is not for your code.** JavaScript in the browser cannot read it.

## Who is signed in

A page asks this first, to show a name or its form:

```js
const { data } = await (await fetch("/.auth/me")).json();
if (!data.signedIn) {
  showForm();
} else if (data.member) {
  greet(data.member.name ?? "you", data.member.roles);
}
```

| Answer                                           | What it means                                                                     |
| ------------------------------------------------ | --------------------------------------------------------------------------------- |
| `{ "signedIn": false }`                          | Nobody is signed in, or not any more. It is no error: the status is 200           |
| `{ "signedIn": true }`                           | Somebody is, and they are [no member](./members.md) here                          |
| `{ "signedIn": true, "member": { "id": …, … } }` | With `name`, if the member has one, and `roles`: the names of their roles, sorted |

With [several companies](../data/companies.md), ask below the address of the company: `/w/acme/.auth/me`. Then `member` has its name in `workspace`, too. For a company to which the person does not belong, the answer is the same as for one that there is not.

- **It gives no right.** A page can hide a button by it. Whether somebody may do something is decided by the request that does it.
- **Every member can read the names of their own roles** here. So give a role no name that they should not see.
- **A 503 does not mean that nobody is signed in:** the database is away. Ask again, and do not show the form.
- **A page that your server makes** can ask too: hand on the `Cookie` of the visitor.

## A new password

```js
await send("/.auth/new-password", { address: "ana@example.com" });
await send("/.auth/finish", { link: code, password });
```

The answer is the same whether the address has an account or not, so nobody learns who is with you. With the new password, all other browsers of this person are signed out.

A password has 15 characters at least, and no other rule: a sentence is good. One that many people think of, that repeats itself, or that is mostly the name of the app or the part of the address before the `@` is refused. **The whole address is not refused today,** so let your page do that.

## Before something risky

Giving a [role](./members.md#give-and-take-roles) and making a [token](./tokens.md) need somebody who has signed in within the last 10 minutes, because by then somebody else may sit there. Otherwise the answer is 401 `auth.step_up_required`. Then ask for the password, send it to `/.auth/sign-in`, and send the same request again.

## A page at another address

A page that does not come from the app itself, such as a React app at `https://shop.example.com`, can use it once it is named. This is CORS, and there is no code to write for it. [A web page with React or Vue](../programs/web-pages.md) shows the whole of it:

```sh
APP__CORE__ALLOW_ORIGINS=["https://shop.example.com"]
```

**The cookie works only within one website,** whatever the setting says. For a browser, `shop.example.com` and `api.example.com` are one, because both end in `example.com`. For a page at `https://my-shop.example.org`, it neither keeps the cookie nor sends it: signing in answers 200, and the next request 401. Put both below one name, or put a [proxy](../online/proxy.md) in front of both. A program that can keep a secret uses a [token](./tokens.md), but never put one into a page: everybody who opens the page can read it.

- **Name only your own websites.** Such a page can do in the browser of a member all that the member can. With an address for each company, it can do that in every company, so never name the website of a customer.
- **Each address is written out,** with `https://` and without a `/` at the end. With `*` or a pattern, the app does not start. In development, `http://localhost:5173` is allowed too.
- **It stands outside of the app,** in a variable or in `.env`, and never in `app.config.json`.

The page has to ask for the cookie to be sent:

```js
await fetch("https://api.example.com/invoices", { credentials: "include" });
```

In development, open the link of `dev` once in this browser, then the page as `http://localhost:5173`, and let it ask `http://localhost:3000`: `localhost` and `127.0.0.1` are two websites.

An address that is not named gets `auth.cross_site` when it wants to change something with the cookie of a member, and the browser keeps every answer from it.

The page can read every answer, but not the headers `ETag` and `Retry-After`. Take the `version` of a record from the answer itself, and after a 429 wait a little longer each time.

## Limits

| What                                          | Limit                                                |
| --------------------------------------------- | ---------------------------------------------------- |
| Wrong passwords for one address               | 10 in 15 minutes                                     |
| Wrong passwords from one network              | 100 in 15 minutes: `APP__CORE__FAILURES_PER_NETWORK` |
| People who sign up from one network           | 5 in an hour: `APP__CORE__SIGN_UPS_PER_NETWORK`      |
| Codes for one address                         | 5 in an hour. The newest one counts                  |
| A code for signing up, and for a new password | Counts for 7 days, and for one hour                  |

A browser from which Ana has signed in before has a limit of its own. So a stranger who types wrong passwords for her address does not lock her out there.

## Errors

In development, a request from another website hears only `ready`, as everybody does who has not opened the link of `dev`.

| Status | `code`            | When                                                                                |
| ------ | ----------------- | ----------------------------------------------------------------------------------- |
| 401    | `auth.failed`     | The address, the password or the code is wrong. It does not say which               |
| 403    | `auth.cross_site` | The request came from another website, or without `Origin` although it has a cookie |
| 403    | `access.denied`   | Nobody can sign up here: `APP__CORE__SIGN_UP` is not `true`                         |
| 422    | `input.invalid`   | The address has no right form, or the password is too short or too easy to guess    |
| 429    | `limit.exceeded`  | Too many tries                                                                      |

## Coming from NestJS

| NestJS                                | Here                                                                                                              |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `@nestjs/passport`, a `LocalStrategy` | Nothing                                                                                                           |
| `JwtModule`, `@nestjs/jwt`            | Nothing. A sign-in stands in the database                                                                         |
| `AuthGuard` on each controller        | Nothing. A route is for members, unless it has `from: "anyone"`                                                   |
| `bcrypt.hash()`                       | Nothing                                                                                                           |
| `@Req() request`, `request.user`      | `data`, which finds what this person may see. `request.user.id` itself is [not there](../not-there-yet.md#routes) |

## Related

- [Members](./members.md) · [Tokens](./tokens.md): for programs · [Tests](../data/companies.md#test-it): there, everybody is signed in
- Reference: [Settings](../reference/settings.md)

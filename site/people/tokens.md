# Tokens

A token lets a program use your app as one of its members: a script, a till, another server. It has the roles of this member, or only their right to read.

## Make one

Ana makes it for herself, in a page of your app or with her cookies:

```sh
curl "$APP/api/v1/core/token/create" --json '{ "name": "The till in the shop", "scope": "everything", "days": 90 }'
```

| Value   | Default | What it is                                   |
| ------- | ------- | -------------------------------------------- |
| `name`  | needed  | What it is for, up to 80 characters          |
| `scope` | needed  | `everything` that Ana may do, or only `read` |
| `days`  | 90      | For how long it counts, up to 365            |

The answer has the `secret`, once and never again:

```json
{
  "id": "01a2…",
  "version": 1,
  "scope": "everything",
  "secret": "fwt_…",
  "endsAt": "2027-03-27T10:00:00.000Z"
}
```

She needs `allow("core.token.create")`, which owners have, and she has to have [signed in within the last 10 minutes](./signing-in.md#before-something-risky).

## Use it

```sh
curl "$APP/api/v1/invoices" --header "Authorization: Bearer fwt_…"
```

It works for the ready-made addresses and for your own routes. `who` is Ana, and the [history](../data/history.md) of what it changes has her name and the ID of the token.

- **What Ana may do changes?** Then the token may do the same, from the next request on. If she loses her roles, it can do nothing.
- **It cannot give roles or make tokens,** whatever Ana may do: 403 `access.person_only`.
- **It belongs to one company,** so with [several](../data/companies.md) no address has to name it.
- **In development,** a wrong token hears only `ready`, as everybody does who has not opened the link of `dev`.

**For a program that belongs to nobody,** make a member of its own, such as "Till", with a role that allows only what it needs. Otherwise it stops when Ana leaves.

## Replace and stop it

```sh
curl "$APP/api/v1/core/token/replace" --header 'If-Match: "1"' --json '{ "token": "01a2…", "oldDays": 7 }'
curl "$APP/api/v1/core/token/stop" --json '{ "token": "01a2…" }'
```

`replace` gives a new secret. `If-Match` has the `version` of the token. The old one counts for `oldDays` more, 7 without it and 0 for not at all, so you can change the program meanwhile. `stop` ends all of it at once, on every server, and nothing brings it back.

Everybody can stop their own tokens. Whoever has `allow("core.token.stop")` can stop those of others.

## A secret got out

1. Stop the token.
2. Look at the [history](../data/history.md) for what it did: each entry has the ID of the token.

The app keeps no secret, only its hash. Each begins with `fwt_` and has 107 more characters, so a program that looks for lost secrets can find it: `fwt_[A-Za-z0-9_-]{107}`.

If a copy of your database got out, `npx fw-dev key new --old-ends=now` ends every token of the app.

## Limits

50 tokens for each member that have not ended.

## Errors

| Status | `code`                   | When                                                     |
| ------ | ------------------------ | -------------------------------------------------------- |
| 401    | `auth.required`          | There is no such token, or it is written wrongly         |
| 401    | `auth.token_ended`       | It has ended, or somebody stopped it                     |
| 401    | `auth.step_up_required`  | To make one: the sign-in is older than 10 minutes        |
| 403    | `auth.missing_scope`     | It may only `read`                                       |
| 403    | `access.person_only`     | A token wants to give a role, or to make or stop a token |
| 403    | `access.too_many_tokens` | There are 50 already                                     |

## Not there yet

A list of the tokens over REST, rights for a single token that differ from those of its member, and accounts for services.

## Related

- [Signing up and in](./signing-in.md): for people · [Routes](../core/routes.md#who-may-call-it): signed messages, for Stripe and others

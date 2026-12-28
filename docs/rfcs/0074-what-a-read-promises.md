# RFC 74: What a read promises

Status: accepted

Stories: S-042.4, S-050.1

Decisions used: DAT-09 (Agreed)

Decisions added or changed: None

## Summary

You always see your own last change. What others have changed can be up to 5 seconds old. Whoever needs more writes `strong`. Today every answer is newer than that. But copies of the database for reading can only come later if nobody relies on it, so the promise is written down before anybody builds on us.

## Example

```ts
export const checkAccount = route("POST /accounts/:account/check", {
  async handle({ params, data }) {
    const tickets = await data.ticket.find({ where: { account: params.account } }); // may be 5 seconds old
    const balance = await data.account.get(params.account, { strong: true }); // nothing older than this request
    return { open: tickets.length, balance: balance.amount };
  },
});
```

With TypeORM or Prisma, whoever adds a copy of the database finds out by their customers: somebody saves, the page loads again, and the change is gone.

## Rules

### Without a word

1. A question sees each change that the same caller has saved before: from an earlier request once they got its answer, and from the same request at once. A caller is a member, a token, or somebody who is signed in without a workspace. A visitor who is not signed in is known by their browser, which sends back what the last answer gave it. A program that does not send it back has rule 2.
2. What anybody else has saved, it sees after 5 seconds at the latest.
3. All questions of one request that only reads see the database at one moment, as before ([RFC 58](./0058-routes.md)). A `strong` one can be newer than the others.
4. In an action, nothing is old. It reads what is saved, by [RFC 16](./0016-connections-and-transactions.md) rule 14.
5. A job sees what had been saved when it was promised, and so does work that follows an event.
6. Whoever hears of a change by a live update ([RFC 68](./0068-live-updates.md)) sees it with the next question.
7. The next page of a list is never older than the page before it.

### What is never old

8. Who somebody is and what they may do is never old: sign-ins, tokens, members, their roles, and a company that was suspended. What was taken away is gone with the next request. Rule 19 names the one exception.

### `strong`

9. A `strong` question sees everything that had been saved when the request began, by whomever. In a job, that is when the try began.
10. It is written `strong: true`: in the question of `find` and `each`, and in the options of `findOne`, `get`, `count`, `sum` and `history`, beside `certain`. Any other value than `true` or `false` is refused like every wrong value in that place: `input.invalid` in a question ([RFC 27](./0027-finding-records.md) rule 1), `request.invalid` in an address ([RFC 37](./0037-rest-and-its-description.md) rules 20 and 22), and in an option of code like a wrong `certain`.
11. `exists` is always `strong`, as it is always `certain`: it is there to decide something.
12. In an action, `strong` is allowed and changes nothing.
13. If the transaction of the request cannot promise rule 9 any more, the question gets one of its own. It gives back the first connection before it takes another one.

### What it means today

14. On one database server, rule 9 holds for every question of a request. So `strong` is taken and costs nothing.
15. On a Galera cluster, a `strong` question waits as RFC 16 rule 29 says. Until that is built, it stays an error there, also in an action. The app knows a cluster by what each server says of itself when it is connected to. `exists` answers there as before.
16. The guide and the page on reading say rules 1, 2 and 9 in the first lines about `find`, and that today's answers are newer than promised.

### In tests

17. This is not there yet: it comes together with the copies of the database. `testApp(folder, { oldReads: true })` gives the oldest answer that is allowed, so an app can find its mistakes before there is a copy. A question without `strong` sees what had been saved up to one moment, in the order in which it was saved, and nothing after it. This moment is the latest of these:
    - 5 seconds ago, by the clock of the test (rule 2)
    - the last change of the same caller (rule 1)
    - for a job, or work after an event, what had been saved when it was promised (rule 5)
    - the last change of which this caller heard, and the moment of the page before (rules 6 and 7)
    - the last change of what this caller may do (rule 18)

### When a right changes

18. A question never shows a moment before the last change of what this member may do. Eva takes the salary out of a ticket and then makes Tom an agent: he never sees the ticket as it was before.
19. A right that depends on a record, such as "only my own tickets", can last up to 5 seconds longer, like the record itself. The record and all that its condition looks at then come from the same moment, so whoever just lost a record sees it only as it was when they still had it.
20. Whether somebody hears of a change by a live update is decided with nothing that is older than this change.

## Tables and types

No tables.

```ts
/** For `findOne`, `get`, `count`, `sum` and `history`. `Question` has it already, for `find` and `each`. */
interface StrongOption {
  readonly strong?: boolean;
}
export function testApp(folder: string, options?: { readonly oldReads?: boolean }): Promise<TestApp>;
```

## Errors

| Code                               | When                                                    | What to do              |
| ---------------------------------- | ------------------------------------------------------- | ----------------------- |
| `input.invalid`, `request.invalid` | Rule 10                                                 | Write `true` or `false` |
| `data.query_too_slow`              | A cluster did not get there in the time of the question | Try again               |

## Security and tenancy

- **Rules 8 and 18 belong together.** With the first alone, a new right could meet an old record, and show somebody what they were never allowed to see.
- **Today none of this can happen:** every answer comes from the one database. Rules 18 to 20 bind whoever builds the copies.
- **Whoever decides about money or places** does that in an action, where nothing is old. `strong` is for a page that shows it.

## What we did not choose, and why

| Alternative                                       | Why not                                                                                                                               |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Everything is always new, as today                | Every question of every server then goes to one database for ever. To promise less later would break apps in a way that no test shows |
| Only "sometime later", as many databases say      | Nobody can build a page on that. With rules 1, 6 and 7, nobody notices an old answer who only looks at their own work                 |
| `strong` as the usual, and a word for old answers | Nobody would write that word, and a copy would have nothing to do                                                                     |
| A setting for a whole collection                  | The same account is shown in a list and checked before a payment. It depends on the question                                          |

## Left out

**The copies themselves:** how a server knows how far a copy is, which one it asks, and what a program over HTTP has to send back for rule 1. This comes as a design of its own, when a trial has shown that it works on both databases.

## Order of building

| Slice | What                                                                                                                    | After       |
| ----- | ----------------------------------------------------------------------------------------------------------------------- | ----------- |
| 1     | Rules 9 to 16: `strong` is taken everywhere, and the promise stands in the pages                                        |             |
| 2     | Rule 17. It was looked at, and is no small piece: it needs new rights with old records in one request, as the copies do | The copies  |
| 3     | `strong` on a cluster: RFC 16 rule 29                                                                                   | The cluster |

## How to test it

1. Each of the forms in rule 10 with `strong`, in a route, in an action and over REST: the same answer as without. A text in its place throws.
2. With `oldReads`: Ana saves and reads her change at once, and the job of this change finds it. Ben does not see it, sees it with `strong`, and sees it when the clock is 5 seconds later.
3. (S) With `oldReads`: a role that was taken away a moment ago. The next request is refused.

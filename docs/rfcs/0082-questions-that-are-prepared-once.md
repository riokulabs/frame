# RFC 82: Questions that are prepared once

Status: accepted

Stories: S-055.1

Decisions used: DAT-01, DAT-02, DAT-07, AUT-02, TEN-02

Decisions added or changed: none

## Summary

Each list builds its statement anew: the columns, the rights, the conditions, the order. All of that leads to a text that the app has kept already. From now on, a question is prepared the first time that it is asked. The next one with the same form and the same roles only fills in its values.

**No value, no person and no company is kept.** What somebody may see is still decided by the roles of that moment.

## Example

```ts
export const free = route("GET /tents/free", { from: "members", handle: ({ data }) => data.tent.find({ status: "free" }) });
```

Nothing changes for whoever writes this. In NestJS with TypeORM, the query is built anew for each call too. Drizzle and Prisma let a developer prepare a statement by hand. Here nobody has to think of it.

## Rules

### What is kept

1. A **prepared question** has the text of the statement, for each place in it where its value comes from and how it is changed before it is sent, and how a row is read.
2. It is found by its **form**: the collection, the fields that are asked for, the order, the filter without its values, whether a page before it is named, for which purpose it is asked, whether who asks comes along ([RFC 81](./0081-who-asks-in-the-same-message.md) rule 10), and for each principal the kind and the set of roles. Each part says its length, so that no two forms look the same.
3. It never holds a value, a member, a token or a workspace. The rule for a set of roles names the member only by a parameter ([RFC 22](./0022-access-rules.md)).
4. At most 1,000 are kept for each opened database. The one that was not used for the longest time goes first. They end with the app that was opened, so another model never meets them.

### How it is made

5. While a statement is built, the value itself is not there. In its place stands a **slot**, which can do two things:
    - `send(change)`: the value goes to the server at this place, changed by this function, such as a text with its signs for `like`.
    - `ask(question)`: the answer to a question about the value, if the text depends on it. For example: is it empty, how long is the list, is there a text behind it.
6. Everything else that somebody does with a slot throws. So a text can never depend on a value without anybody knowing.
7. Each `ask` and its answer belong to the prepared question. Before it is used again, all of them are asked of the new values, in the same order. Is one answer another one, it does not fit.
8. For one form there are at most 8 prepared questions with different answers. Further ones are built each time and not kept.
9. `change` and `question` depend on nothing but the value, and are the same functions the first time and each time after.
10. The first time, the statement is checked as each other one (RFC 16 rules 52 to 69). The place of the workspace is found by that check. From then on, the session alone fills it in.

### How it is used

11. The input is read and checked each time, before anybody looks for a prepared question. So a wrong question gets the same answer as today, and a refusal comes from the rights as today.
12. The rule of the roles is asked for each time (RFC 22). If it says that nothing may be seen, no question is sent, prepared or not.
13. A value that cannot be changed gives the same error as without preparing.
14. In production, prepared questions are used as they are. In development and in tests, **each one is built anew as well**, with its values. Text and values have to be the same, or the statement is not sent, and there is an error. That is the setting `databaseStatements`, as today.
15. Prepared are: a list, a record by its ID, the look for records before a change, and the lock of one record. What an `include` brings, a count and a sum are built each time, until somebody has measured them.

## Errors

None are new.

## Security and tenancy

- **The wrong roles:** a prepared question for other roles would show too much. So the roles stand in the form, and who asks is compared in the answer as before (RFC 81 rule 12).
- **The wrong company:** the workspace has its place from the check of the statement, and only the session fills it in. Two companies with the same form share the text, and nothing else.
- **A value that changes the text:** rules 5 to 7. An empty text, a list with another length or a parameter that is missing leads to another prepared question.
- **Memory:** somebody can invent forms without end. The oldest go, and a form is no longer than 10,000 characters, as today.

## What we did not choose, and why

- **To prepare all at the start.** Fields, order, filter and roles can stand together in too many ways.
- **To write SQL without the builder.** It would save the first building only, and the check of each statement rests on its tree.
- **To let the app developer prepare.** One more thing to know, and to forget.

## How to test it

| Rules | Test |
| --- | --- |
| 2, 3, 12 | (S) Two people with other roles, and two companies with the same role, ask the same one after the other: each gets their own |
| 5 to 7 | (S) The same filter with a usual text, an empty one, `null`, lists of other lengths, and a text with nothing behind it, in every order: the same records as without preparing |
| 8 | A ninth answer: right, and not kept |

By hand: thousands of random questions with changing roles, prepared and built anew side by side. The time before and after.

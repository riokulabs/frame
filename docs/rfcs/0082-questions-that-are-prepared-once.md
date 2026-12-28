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
export const free = route("GET /tents/free", {
  from: "members",
  handle: ({ data }) => data.tent.find({ status: "free" }),
});
```

Nothing changes for whoever writes this. In NestJS with TypeORM, the query is built anew for each call too. Drizzle and Prisma let a developer prepare a statement by hand. Here nobody has to think of it.

## Rules

### What is kept

1. A **prepared question** has the text of the statement, for each place in it where its value comes from, and how a row is read. A question that is read in two statements, such as a list in an order by a field that can be empty, keeps both, and when the second one is sent. Nothing in it is of a request: no value, no principal, no member, no token, no session and no workspace.
2. It is found by its **form**, which is plain data. **The code that builds the statement gets the form, and nothing else.** So whatever changes the text has to stand in the form, also what somebody adds later.
3. The form has:
   - the collection, the fields, the order, for which purpose it is asked, whether it is about now or the past, how texts and links come, whether there is a limit, whether it begins at the first record or skips some, and whether a page before it is named
   - the filter, with the **class** of each value (rule 5) in place of the value
   - each principal in its order. An agent is several sides, and each stands by itself: the person for whom it acts, and each agent of the chain. Of each side: the kind, its own roles, whether it has a member, and whether it is a system role. One function makes this part, for the rules of the roles ([RFC 22](./0022-access-rules.md)) too
   - whether who asks comes along ([RFC 81](./0081-who-asks-in-the-same-message.md) rule 10)
4. Each part of the form says its length, so that no two look the same. A form of more than 10,000 characters is built each time.

### How it is made

5. Before anything is built, one function gives each value its class: missing, `null`, an empty text, a text with nothing behind it in the order of texts, a decimal number with the count of its digits behind the point, a list with its length and the class of each item, or any other. **Of the option of an `enum` or a state in the mark of a page, the class is its place in the order of the options, or that the model does not have it:** the statement names the options before it. The length of a list is rounded up to 1, 2, 4 and so on, with the last value repeated, as today. The text may depend on a value only through its class.
6. In place of a value, the statement gets a **slot**: the name of the value, and by which change it is sent, such as the signs for `like`. All changes stand in one file, each with a name. None of them holds anything.
7. The time, the zone, the limit, the place where a page begins, the most bytes of an answer and the member are values too, each with a slot.
8. When the statement is built, **each place in it has to have an origin:** a slot, the workspace of the session, or a constant that says it is one. If one has none, nothing is kept.
9. The statement is checked as each other one ([RFC 16](./0016-connections-and-transactions.md) rules 52 to 69). For a prepared one, only the slot of the session counts as the workspace, and never a value that is equal to it. The session fills in each such place, also those in who asks.
10. **The first time, also in production, the statement is built as without preparing as well,** with its values. If the text or a value differs, that one is sent, nothing is kept, and the log says which collection it was, without a value and once for each form.
11. In development and in tests, rule 10 holds each time, and a difference is an error. That is the setting `databaseStatements`, as today. With `anew`, nothing is prepared.
12. At most 1,000 are kept for each opened database. The one that was not used for the longest time goes first. They end with the app that was opened, so another model never meets them.

### How it is used

13. The input is read and checked each time, before anybody looks for a prepared question. So a wrong question gets the same answer as today.
14. The rule of the roles is asked for each time (RFC 22). If it says that nothing may be seen, no question is sent, prepared or not.
15. A value that cannot be changed gives the same error as without preparing.
16. Prepared are: a list, a record by its ID, the look for records before a change, and the lock of one record. What an `include` brings, a count and a sum are built each time, until somebody has measured them.

## Errors

None are new.

## Security and tenancy

- **The wrong roles:** a prepared question for other roles would show too much. So the roles stand in the form, and who asks is compared in the answer as before (RFC 81 rule 12).
- **The wrong company:** the workspace has its place from the check of the statement, and only the session fills it in. Two companies with the same form share the text, and nothing else.
- **A value that changes the text:** rules 2 and 5. An empty text, a list with another length, a number with more digits, a mark at another option or a parameter that is missing leads to another prepared question. `startsWith` with an empty text gives nothing. Prepared without its class, it would give all.
- **A value of the first person that stays:** rules 1, 7 and 8. Without an origin for each place, nothing is kept.
- **Memory:** somebody can invent forms without end. The oldest go, and a form is no longer than 10,000 characters, as today.

## What we did not choose, and why

- **To prepare all at the start.** Fields, order, filter and roles can stand together in too many ways.
- **To write SQL without the builder.** It would save the first building only, and the check of each statement rests on its tree.
- **A stand-in for each value that notices what is done with it.** JavaScript tells nobody about `===`, `typeof` or `??`. So the class is there before anything is built.
- **To let the app developer prepare.** One more thing to know, and to forget.

## How to test it

| Rules    | Test                                                                                                                                                                                                                                                                                          |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2, 3, 14 | (S) Two people with other roles, and two companies with the same role, ask the same one after the other: each gets their own                                                                                                                                                                  |
| 5, 6     | (S) The same filter with a usual text, an empty one, `null`, lists of other lengths, a text with nothing behind it, and 10.5 before 10.259, alone and in a list, in every order. And the pages of a list in the order of an `enum`, behind each option: the same records as without preparing |
| 7, 8     | (S) A value that comes past a slot: the statement is not kept, and the next person gets their own                                                                                                                                                                                             |

By hand: thousands of random questions with changing roles, prepared and built anew side by side. The time before and after.

# RFC 81: Who asks, in the same message as the question

Status: accepted

Stories: S-055.1, S-042.4, S-061.1

Decisions used: DAT-01, DAT-02, DAT-07, AUT-02, AUT-03, TEN-02

Decisions added or changed: none

## Summary

A list needs one thing from the database: its records. Today it also asks who may see them, and has messages before and behind it that ask for nothing. From now on, the member and their roles come in the same answer as the records.

**No right comes from memory.** The app remembers which roles somebody had last, only to write the question. The answer says which roles count now. If they are others, nobody sees a record of that answer, and the question is asked again.

## Example

```ts
export const free = route("GET /tents/free", {
  from: "members",
  handle: ({ data }) => data.tent.find({ status: "free" }),
});
```

Nothing changes for whoever writes this, and nothing for whoever asks. In NestJS, a guard asks for the user and their roles, and then the service asks for the records.

| Messages, with a token          | PostgreSQL | MariaDB |
| ------------------------------- | ---------- | ------- |
| A list or a record through REST | 5 → 2      | 11 → 2  |
| The first question of a route   | 5 → 4      | 11 → 6  |
| A change of one record          | 7 → 6      | 13 → 7  |

Before the arrow stands what [RFC 16](./0016-connections-and-transactions.md) rules 99 to 113 and [RFC 24](./0024-saving-records.md) rules 62 to 68 leave.

## Rules

### Settings that stay

1. A connection is **direct** if the server calls it by the number that it had when it opened (RFC 19 rule 14). If it is not, or nobody can say, rules 2 to 7 do not hold, and all goes as RFC 16 says.
2. On a direct connection, the settings of RFC 16 rules 27, 28 and 42 are given once for the session, right after it opens, and again behind each cleaning: on PostgreSQL in the same message, on MariaDB with one `SET`. A transaction goes on giving its own (RFC 16 rule 84).
3. A question outside of a transaction proves them: its answer has a column with the values of all of these settings and the account in use, as the server has them. If one is not as it should be, the answer is thrown away, the connection is cleaned, and the question goes in a transaction.
4. For a look alone (RFC 16 rule 93), the server ends what is too slow on such a connection. So RFC 16 rule 96 counts only for the others.
5. After a statement outside of a transaction, a direct connection is not cleaned on MariaDB either: it leaves nothing there. So the server keeps what was prepared, and a statement with values takes one message.
6. After a transaction on MariaDB, the settings of rule 2 are given in place of the reset, if all of its statements were those that RFC 16 rules 52 to 68 allow, or fixed ones of `database`. None of those can leave a lock, a temporary table or a setting. After an error, and after 1,000 transactions, it is the reset.
7. On MariaDB, a connection keeps 100 prepared statements at most, as with the names of RFC 16 rule 87.

### The question

8. For each asker in each workspace, the app remembers the last answer of the database to "who is this, with which roles" ([RFC 38](./0038-members-and-roles.md) rule 5). It keeps 10,000 at most, in memory, and no secret. This is the **guess**.
9. The guess decides one thing: how a statement is written. No answer, no refusal, no limit and no line in the log comes from it.
10. The statement has two parts. **Who:** the member and their roles, with the conditions that count today, as one row, or none if nobody may ask. **What:** the question, written for the roles of the guess. They stand beside each other (`who LEFT JOIN what ON true`), so who comes also without a record. The database works out who once, and not for each record.
11. The question is checked for its workspace by itself, before it is put beside who (RFC 16 rule 52). Who names its workspace in each of its tables.
12. From who, the app makes the principal with the same code as today. The records count only if that principal is the same as the guess in everything: kind, member, each role.
13. If it is another one, nothing of the records is read, counted or logged. The new principal is the next guess, and the question goes once more, as without a guess. So does one that had no row for who.
14. A refusal never comes from a guess: if the question would be refused for those roles, such as for a field that they may not read, it goes as without a guess.
15. An error of the statement is that of the question, as today.
16. **Outside of a transaction** go questions of an edge that are one statement: a list, or a record by its ID, without `include`, `count` or `strong`. Such a question sees one moment, because it is one statement.
17. **In a route, a rule or a hook,** the first question of a transaction that reads brings who along, and the transaction stays. Its further questions see the same moment (RFC 58), and who is not asked again.
18. All that counts a transaction that reads counts such a question: the places among those who wait, `contract`, traces, and the time of a slow request.

### A change

19. The statement that locks and reads the one record of an action (RFC 24 rule 3) brings who along, if by the guess the action is allowed. If who is another principal, the right is decided anew with that one, before anything else happens. The lock ends with the transaction.
20. On PostgreSQL, a statement that waits for a lock has who from before the wait. That is no older than today, where the roles are asked before the lock.

## Errors

None are new.

## Security and tenancy

- **A role that was taken away** counts from the next statement on, as before: the database says in each answer which roles there are.
- **What the app learns by a wrong guess:** records reach its memory that this person may no longer see. They go no further than rule 13. The time that it took can say that a guess was wrong, which the person knows already.
- **Workspaces:** two conditions keep them apart, one in each part, and each is checked by itself.
- **A program that shares connections** gets none of this. The proof of rule 3 is there for the case that nobody noticed it.
- **What one company could leave for the next** on MariaDB (rule 6): nothing that the check lets through can leave something. The reset stays as a second net.

## What we did not choose, and why

- **To keep roles for some seconds.** One question less, but a role that was taken away would go on counting.
- **To bring the look at the token along too.** One message less. But the code of an edge would run for somebody whom nobody has checked.
- **To let the first question of a route go without a transaction.** Nobody knows whether a second one follows, and both have to see the same moment.
- **To work out the rights in the database.** Then no guess is needed, but there would be a second place that decides what somebody may see.

## How to test it

| Rules          | Test                                                                                                                                                                                                                |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 9, 12, 13      | (S) A role is taken away, another one is given, a member is suspended, and a token is stopped, each right before the next list: nobody sees a record or a field too much, and whoever may see more sees it. On both |
| 3              | (S) Somebody has changed each of the settings on the connection: the answer is right                                                                                                                                |
| 11             | (S) Two companies ask the same question with the same roles, one right after the other: each sees its own                                                                                                           |
| 6              | (S) Two companies on one connection: a user variable, `autocommit` and a failed transaction are left, and the second finds none                                                                                     |
| 10, 16, 17, 19 | The test that counts messages has the numbers of the table above                                                                                                                                                    |

By hand: thousands of random questions with roles that change all the time, beside the same ones asked as today; PgBouncer and MaxScale in between; a list that is too slow.

**Tried so far,** on PostgreSQL 16 and MariaDB 11.8 with the driver alone: who and a list in one statement, with a stopped token and with a company that has no records; the settings behind `RESET ALL`; 100 runs on MariaDB with one preparation.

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
| A list or a record through REST | 5 → 2      | 10 → 2  |
| The first question of a route   | 5 → 4      | 10 → 5  |
| A change of one record          | 7 → 5      | 14 → 6  |

On PostgreSQL, a connection with five such requests or more in a second sends one message more, behind an answer and once a second at most (RFC 16 rule 119).

With a cookie, a request goes on as today. Before the arrow stands what [RFC 16](./0016-connections-and-transactions.md) rules 99 to 113 and [RFC 24](./0024-saving-records.md) rules 62 to 68 leave.

## Rules

### Settings that stay

1. A connection is **direct** if the server calls it by the number that it had when it opened (RFC 19 rule 14). If it is not, or nobody can say, rules 2 to 7 do not hold, and all goes as RFC 16 says.
2. On a direct connection, these settings are given once for the session, right after it opens, and again behind each cleaning: all that RFC 16 gives with a transaction (rules 27, 28, 42, 80 and 85), and the isolation of a transaction that reads. On MariaDB also `autocommit = 1`, that it may write, and a `group_concat_max_len` that no list of roles reaches. On PostgreSQL, `plan_cache_mode` is `auto` there, unlike in a transaction that reads: the server keeps the plan of the look at who asks for a second at most (RFC 16 rules 104 and 119). Planning it each time cost the database almost half a millisecond for each list. One list in the code serves the transaction and the session. On PostgreSQL they stand in the message of the cleaning, on MariaDB in one `SET`, sent only once the server has said how the transaction ended: `autocommit = 1` would save an open one. A transaction goes on giving its own (RFC 16 rules 84 and 102).
3. A question outside of a transaction proves them. Its answer has a column with the values of all of these settings, the account in use and the number of the connection, as the server has them, and on MariaDB `@@in_transaction`. PostgreSQL says with each answer whether a transaction is open. If one of them is not as it should be, **or a transaction is open,** the answer is thrown away, the connection is closed, and the question goes in a transaction. After an open transaction it goes alone once more, as a look does (RFC 16 rule 98), because a new transaction would not notice another open one. In one that somebody left open, old roles and old records would fit together, and rule 12 would notice nothing.
4. For a look alone (RFC 16 rule 93), the server ends what is too slow on such a connection. So RFC 16 rule 96 counts only for the others. It brings the proof of rule 3 too, because rule 6 takes away the reset on which RFC 16 rule 98 counts. After an open transaction it is made alone once more, as that rule says.
5. After a statement outside of a transaction, a direct connection is not cleaned on MariaDB either: it leaves nothing there. So the server keeps what was prepared, and a statement with values takes one message.
6. After a transaction that was saved, a direct connection is not cleaned, on both databases, if all of it went through a session, whose statements RFC 16 rules 52 to 68 allow, or was a look alone. Those cannot leave a lock, a temporary table or a setting. On PostgreSQL `COMMIT` goes alone then: what a transaction sets there ends with it. On MariaDB the settings of rule 2 are given again, because those of the transaction stay. After anything else, such as a procedure of `database`, after an error, and after 1,000 transactions, the connection is cleaned as RFC 16 rule 88 says, and gets its settings again. RFC 16 rule 95 counts on the reset for `timestamp`; here it counts on this rule.
7. On MariaDB, a connection keeps 100 prepared statements at most, as with the names of RFC 16 rule 87. All connections of a server together may have `max_prepared_stmt_count` of them, 16,382 if nobody says otherwise. If the server takes no more (1461), RFC 16 rules 90 and 92 hold: what failed runs again once, and until this database is opened again, each transaction is followed by the reset.

### The question

8. For each token with its member, in each workspace, the app remembers the last answer of the database to "who is this, with which roles" ([RFC 38](./0038-the-roles-of-a-member.md) rule 5). It keeps 10,000 at most, in memory, for this opened app alone, and no secret. This is the **guess**. For a cookie there is none: whether somebody is a member is asked before any code runs for them, as today.
9. The guess decides one thing: how a statement is written. But for the two errors of rule 15, no answer, no refusal, no limit, no number in a trace and no line in the log comes from it, and neither do `can`, the roles that code asks for, live updates, or what a plugin is held to.
10. The statement is the question, written for the roles of the guess, with one more value beside its columns: **who** asks. That is the list of the roles of this member, as JSON and in one order, if the token is theirs and was not stopped and they are active: the conditions that count today. It is empty if nobody may ask, and a list with an empty entry for somebody without a role. The database works it out once, and not for each record. An inner table for who, with the list beside it, made MariaDB work about twice as long. MariaDB may close a list that it had to cut, so that it looks whole. So the limit for it stands among the settings of each transaction, and in the proof of rule 3. **Without a record, nobody comes along.** Then who is asked alone right behind it, on the same connection, with the proof of rule 3, and only after that is the list empty. A role that changed between the two does no harm, because an empty list shows nothing.
11. The question and who are each checked for their workspace by themselves (RFC 16 rule 52): one does not count as tied because the other one is. Who names its workspace in each of its tables.
12. From who, the app makes the principal with the same code as today. The records count only if that principal is the same as the guess in everything that a rule takes from the database: today that is the kind, the member and each role.
13. If it is another one, or there is no row for who, nothing of the records is read, counted or logged. The guess is forgotten, and the question goes once more, as without one.
14. A refusal never comes from a guess: if the question would be refused for those roles, such as for a field that they may not read, it goes as without a guess.
15. An error can come from a question that was written for the old roles. So the code of the error decides, by its name:
    - `database.busy`: it is the answer at once, and the guess stays.
    - `database.conflict` and `database.unavailable`: it is the answer at once, and the guess is forgotten. Nobody asks who then, because a table that is locked can be one of those. Whoever asked once more would wait twice.
    - Any other error of the database: who is asked alone. If it is the guess, the error is the answer. If it is another one, the guess is forgotten, and the question goes once more, as without one. If who cannot be asked, that error is the answer, and the guess is forgotten.
    - Everything else, also a wrong guess: the guess is forgotten, and the question goes once more, as without one. A new code belongs here until it is named above.

    So somebody can hear "try again" once because of roles that they have lost, and measure once how long the old question took. It shows nothing, and the next question asks first.
16. **Outside of a transaction** go questions of an edge that are one statement: a list, or a record by its ID. In a transaction go those with `include`, `count` or `strong`, in an order by a field that can be empty, and a record with links of a field with several. Their first statement brings who along too (rule 17). A list with a field for long texts goes outside: only a text of more than about 47,000 bytes, with 20 records, takes a second statement. If the answer shows that one is needed, after who was compared (rule 12), it is thrown away, and all of it runs in a transaction. The next list of that kind then begins in one, until none of its texts is so long any more. A question outside sees one moment, because it is one statement. On PostgreSQL such a list has no name, so that each gets its own plan. With a name, the server takes one plan for all workspaces after some runs, and a list that is quick for a small one took 57 ms in place of 0.6 for one with 300,000 records. Without a name, it costs about 0.1 ms more than with one. A record by its whole ID can have a name (RFC 16 rule 119) if the statement reads no other table, but for who asks: then its plan is the same for everybody. If its rule or a link asks about related records, it has none, as a list, and costs the database about 0.1 ms more than with one.
17. **In a route, a rule or a hook,** the first question of a transaction that reads brings who along, and the transaction stays. Its further questions see the same moment (RFC 58), and who is not asked again. That a token and its member count was said by the look before, so no code runs for somebody who was closed out.
18. All that counts a transaction that reads counts such a question: the places among those who wait, `contract`, traces, and the time of a slow request.

### A change

19. **Who asks, whether they may see it, and the lock go in one statement,** if all of this is true:
    - The input names exactly one record, and by the catalog the action changes it. What an action behind it changes besides is locked later, as today.
    - Whoever has to be allowed to read the record is the person with the token alone. It is not so for an action that runs as a role, or for an agent.
    - It is the first statement of its transaction: no repeat key, no job, no hook before it that asks for records.
    - Nothing would be refused before it for the roles of the guess, and everything that needs no database was checked.
    - What the guess may see of this collection depends on nothing but columns of the record itself. A condition about related records or a folded text asks another table.
    - On MariaDB, the request says which version it has seen.
20. The statement is the one that locks and reads the record ([RFC 24](./0024-saving-records.md) rule 3), with all that the look for it has today beside the ID: the grants to read, and the restrictions. Who asks is one more value (rule 10). **So nobody waits for a hidden record, and it is not locked behind the statement.** **With a version, neither database waits, as today:** the statement asks for this version too, and skips a record that somebody holds (`SKIP LOCKED`), because of all who wait only one could be saved. Without a version, PostgreSQL waits for a record that fits. MariaDB locks a record before it looks at a condition. So there it goes only with a version, and the record is looked for as a range, from its ID to its ID: only then does the server let go of one that does not fit.
21. If a row comes, who is compared first (rule 12). If it is another one, the transaction ends, the lock with it, and the action begins again without a guess. Otherwise the row is what was read behind the lock, and **the rights are decided from it in memory as today,** to read and to act. The condition in the statement decides only whether it is locked. Rule 15 holds for this statement too: after `database.conflict` or `database.unavailable` the answer comes at once and the guess is forgotten. And when the transaction is tried again, it begins without a guess. So on PostgreSQL, somebody without a version whose role was just taken away can wait once for a record that only the old role could see, and not several times. They hear nothing of it.
22. **If no row comes, nobody knows why:** it is hidden, it is not there, it has another version, somebody holds it, or nobody may ask. Then the guess is forgotten, and in the same transaction all goes on as without one: who, the look for the record, the lock. The answer comes from there alone. That the version is another one is said only after this look has found the record. Neither the log nor a trace says that no row came first.
23. On PostgreSQL, a statement that has waited looks at the condition once more with the new row. Who is from before the wait. That is no older than today, where the roles are asked before the lock.

## Errors

None are new.

## Security and tenancy

- **A role that was taken away** counts from the next statement on, as before: the database says in each answer which roles there are.
- **What the app learns by a wrong guess:** records reach its memory that this person may no longer see. They go no further than rule 13. The time that it took can say that a guess was wrong, which the person knows already.
- **Workspaces:** two conditions keep them apart, one in each part, and each is checked by itself.
- **An empty list** needs two statements. Behind a program that shares connections and has the same number by chance, the two could reach different connections. The list could then be empty by mistake, but it shows nothing.
- **A program that shares connections** gets none of this. The proof of rule 3 is there for the case that nobody noticed it.
- **What one company could leave for the next** on MariaDB (rule 6): nothing that the check lets through can leave something. The reset stays as a second net.

## What we did not choose, and why

- **To keep roles for some seconds.** One question less, but a role that was taken away would go on counting.
- **To bring the look at the token along too.** One message less. But the code of an edge would run for somebody whom nobody has checked.
- **To bring who along for a cookie as well.** The look at a cookie says who the user is, and not whether they are a member. Code of the app would run for somebody who was suspended, and could send a mail before its first question. If the look can say it, for accounts in the same database, that is a step of its own.
- **To let the first question of a route go without a transaction.** Nobody knows whether a second one follows, and both have to see the same moment.
- **To bring who along in every other action,** with the look for the records that its input names. One message less, but in a trial a booking took about 0.08 ms less of the app's time, and the way back after a wrong guess would take some of that.
- **To work out the rights in the database.** Then no guess is needed, but there would be a second place that decides what somebody may see.

## How to test it

| Rules          | Test                                                                                                                                                                                                                                                                                                   |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 9, 12, 13      | (S) A role is taken away, another one is given, a member is suspended, and a token is stopped, each right before the next list: nobody sees a record or a field too much, and whoever may see more sees it. A question that fails for the old roles and is right for the new ones is answered. On both |
| 2, 3, 6        | (S) On one connection, a transaction before the question is left open, or ends in each way that there is, and a role is taken away in between: the old role and its records never come. Each setting of rule 2 is changed: the answer is right. On both                                                |
| 11             | (S) Two companies ask the same question with the same roles, one right after the other: each sees its own                                                                                                                                                                                              |
| 6              | (S) Two companies on one connection: `autocommit` and a failed transaction are left, and the second finds none                                                                                                                                                                                         |
| 19 to 22       | (S) A change of a record that is hidden, not there, held by somebody else, or whose version is another one, with a role that was just taken away or given: the same answers as with a cookie. The hidden one is not locked: somebody else changes it at once                                           |
| 10, 16, 17, 19 | The test that counts messages has the numbers of the table above                                                                                                                                                                                                                                       |

By hand: thousands of random questions with roles that change all the time, beside the same ones asked as today; PgBouncer and MaxScale in between; a list that is too slow.

**Tried so far,** on PostgreSQL 16 and MariaDB 11.8 with the driver alone: who and a list in one statement, with a stopped token and with a company that has no records; the settings behind `RESET ALL`; 100 runs on MariaDB with one preparation.

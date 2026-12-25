# RFC 64: Fair turns between companies

Status: accepted

Stories: S-056.1, and the part of S-056.2 about places

Decisions used: OPS-02, TEN-01 (Agreed); SHR-01, SHR-03, SHR-04, TEN-14 (Recommended)

## What you see of it

Nothing to write. In NestJS, a busy customer slows down all others until you add a queue, a limiter for each customer and a check of the load. Here it is there from the first day:

```ts
export const open = route("GET /invoices/open", {
  handle: ({ data }) => data.invoice.find({ where: { status: "open" } }),
});
```

Acme starts an import that asks 2,500 times a second, ten times what the server can do. Birch opens this list. It takes Birch as long as yesterday, and Acme's program hears within a quarter of a second that it asks too much:

```
HTTP/1.1 429 Too Many Requests
Retry-After: 4

{ "code": "limit.exceeded", "limit": "core.turns", "retry": true, … }
```

If all companies together ask too much, it is 503 with `system.busy`. A request that never had its turn has run no code of yours, so a program can send it again.

The one who runs the app has one new setting, and a switch:

```json
{ "core": { "requestsAtOnce": 1000 } }
```

```
$ frame slow company acme --for "2 hours" --why "Their import runs wild"
```

## What is limited

A server has few connections to the database, normally 10, and each request that needs data holds one for some milliseconds. When too much comes in, this is where everybody waits. Today there is one line, first come, first served. So ten people of one company who change the same record keep all ten connections for three seconds, and everybody else gets an error.

A request that waits for something else, such as another server, holds no connection ([RFC 58](./0058-routes.md)). So a hundred slow calls to an AI service take nobody's turn.

## Rules

### Whose line

1. Each company has a line of its own for connections. All who are not signed in share one line, over all companies, and are treated like one company. So are all whose sign-in this server has not seen yet, in a third line.
2. The line is chosen without the database. A token carries its company and a seal ([RFC 39](./0039-tokens.md) rules 1 and 2). One with a wrong seal is refused without a turn. A token that has ended counts for its company.
3. For a sign-in in a browser, the server remembers for 10 minutes in which companies it was a member, as a hash and for at most 100,000. The secret in the cookie gets a seal, as a token has. So a made-up one is known without the database, and stands with those who are not signed in. One with a right seal that is not remembered for this company stands in the line for new sign-ins, also if it is remembered for another one. So it never counts for a company before its membership is known.
4. What is remembered chooses a line and nothing else. Who asks and what they may do is read from the database each time.
5. If it turns out that somebody signed in is no member of the company, the connection counts for the line of those who are not signed in from then on, and so does the next request.
6. A signed message counts for its company once the signature is right, and before that for those who are not signed in.

### Who is next

7. A free connection goes to the line that has the fewest connections now. If two have equally few, it goes to the one that got its last turn longer ago. Within a line, first come, first served.
8. A line that has a connection already gets another one only while fewer than four fifths of `max` are in use, rounded down. So with 10, the last two are only for lines that have none, and stand idle if there is no such line. It is `max` that counts, not how many are open at the moment. This holds only while a second line asked for a connection within the last 60 seconds. Whoever is alone gets all of them.
9. A request that had a connection before goes to the front of its line, so that work that has begun is finished first.
10. The sign of life, the time and the switches use the connection that stands beside the pool (RFC 63), and wait for nobody. The counts for limits go before all lines, with one connection at most.
11. Nothing that runs is broken off for somebody who waits.

### When it is refused

12. Whoever waits 2 seconds for a connection is refused, as today.
13. If somebody was waiting in the line at every moment of the last 2 seconds, whoever comes new waits 200 milliseconds at most. This ends as soon as the line is empty. Jobs in the line do not count for this, and neither they nor requests of rule 9 wait shorter.
14. Rule 13 needs a connection that came back within the last second. If none did, the database may be the cause. Then everybody waits 2 seconds, and [RFC 16](./0016-connections-and-transactions.md) rule 5 finds out.
15. The answer is `limit.exceeded` with the limit `core.turns` if another line asked within the last 60 seconds, and the own line has at least half of the connections, or more than another one that waits. It is the same for a company that is slowed down. Otherwise it is `system.busy`. For those who are not signed in and for new sign-ins, it is always `system.busy`. If a request had a connection before, its code may have done something. Then it is answered as one that is broken off ([RFC 36](./0036-answering-requests.md) rule 38).
16. `Retry-After` is a random whole number from 1 to 5, and from 2 to 10 under rule 13. So not all come back at once.
17. The answer names no other company and no number of one.

### How much at once

18. A server has at most `core.requestsAtOnce` requests in progress, from 10 to 100,000 and normally 1,000. The next one gets `system.busy` at once. But a line with fewer than 20 in progress still gets in, until there are a tenth more in all. So nobody is shut out because another one filled the server first. This protects the memory, also from requests that need no database.
19. While a second line asked for anything within the last 60 seconds, one line has at most half of these. The next one gets `limit.exceeded` with the limit `core.requestsAtOnce`, or `system.busy` as in rule 15.
20. A request is in progress until the last byte of its answer is sent. An answer that is a stream, such as live updates, counts from its first byte on in a number of its own, ten times as large, and rules 18 and 19 hold there too. If that is full, the answer is `system.busy` in place of the stream. `/.ready` is always answered, and does not count.
21. Rules 18 and 19 are checked as soon as the line is known, before who asks is looked up and before the body is read.

### Jobs, and the switch

22. A job stands in the line of its company, behind the requests. While jobs wait there, every tenth turn of the line is for one of them. So they are slow and never stand still. If it gets no connection within 2 seconds, it is put back, and this does not count as a failed try.
23. A company that is slowed down has one connection and 20 requests in progress on each server at most, and never one of those of rule 8. The switch is a row of `sys_switch` (RFC 63), so it works on every server within 5 seconds.

## What it costs

We calculated 60 seconds with 10 connections and requests that hold one for 40 ms on average, so 250 a second at best. **No database was used:** it shows who gets a turn, not how fast a server is.

| Case                                                    | Today                    | With these rules                      |
| ------------------------------------------------------- | ------------------------ | ------------------------------------- |
| Birch alone, 10 requests a second                       | 95 of 100 within 122 ms  | The same                              |
| Beside it, Acme with 2,500 a second                     | 9 of 10 of Birch refused | None refused, 95 of 100 within 131 ms |
| Beside it, Acme changes one record, 3 seconds each time | 8 of 10 of Birch refused | None refused, 95 of 100 within 195 ms |
| Acme's own refusals                                     | After 2 seconds          | After 0.2 seconds                     |
| Acme alone with 750 a second: finished, and the middle  | 251 a second, 2.0 s      | 252 a second, 0.23 s                  |

- **The fifth that is kept free is a fifth less for the busy ones.** It stands idle as long as every company that asks has a connection, also with two busy companies. Beside Birch, Acme finished 192 requests a second in place of 240. Without it, a quarter of Birch's requests fail in the third case. This is the most expensive choice on this page, and only a full server pays it. Whoever wants it back sets `core.databaseConnections` from 10 to 12.
- **A short wait hits a short wave as well.** After 2 seconds without a pause, a request is refused that would have had its turn after one second.
- **Each server counts for itself.** With four servers, Acme has its share on each of them. To count together would cost a question for each request.
- **Many small companies that all ask too much** share equally, and each is refused something. Fairness brings no more connections.
- **Code that computes for a long time** stops everybody on the server, whatever the lines say. JavaScript does one thing at a time. The warning for this comes with the logs and numbers.
- **Memory:** a hash and a few numbers for each sign-in, about 20 MB at most.

## What we did not choose

| Instead                                                        | Why not                                                                                                                                                                         |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A small fixed number of requests in progress as the main limit | It counts requests that only wait for another server. 50 slow calls to an AI service would close the app while the database has nothing to do. Here, 1,000 only protects memory |
| "At most half for one company"                                 | With three busy companies, the first two would have everything. Fewest first gives half with two, a third with three                                                            |
| A limit for those who wait for one record                      | The record is known only in the middle of the transaction, and a counter for invoice numbers has the same effect. Rule 8 protects the others from both. Colleagues still wait   |
| A line with a fixed length                                     | The right length depends on how fast the database is today. Time does not                                                                                                       |
| To break off what runs                                         | Work that is nearly done would be lost, and done again                                                                                                                          |
| Redis for one count over all servers                           | A second system that has to run, for a better number than anybody needs here                                                                                                    |

## What changes in other pages

- [S-056.1](../specs/S-056-too-much-at-once.md): a request can be refused after 0.2 seconds and not only after 2 (rule 13). Somebody whom a server does not know yet has a line of their own, beside the strangers (rule 3). S-056.2: `core.turns` names no value that is allowed, because it depends on who else is there.
- [RFC 16](./0016-connections-and-transactions.md) rule 5: the 2 seconds can be 200 milliseconds (rule 13).
- [RFC 36](./0036-answering-requests.md) rule 12: step 9 is this page, and its limits for requests come before step 6. Rule 36: `Retry-After` is as in rule 16.
- [RFC 45](./0045-signing-in-with-a-password.md) rule 26: the secret of a sign-in has a seal (rule 3), made with the key of the tokens. It is found by the hash of the rest. So if that key ended, the next answer brings the cookie with a new seal, and nobody has to sign in again. Without the seal, whoever comes to a server for the first time would wait in the same line as a flood of strangers.
- An isolated company has its own connections, and [RFC 35](./0035-workspaces.md) rules 25 and 26 stay. Rules 9, 12 to 21 and 23 hold there too.
- Limits by the minute are in [RFC 60](./0060-around.md). Who causes the load, and other limits for one company (S-056.3), come with the numbers of a running app. Limits for records (S-056.4) are a design of their own.

## Order of building

|     | Slice                                                                                    | Needs                       |
| --- | ---------------------------------------------------------------------------------------- | --------------------------- |
| 1   | Lines in the pool: rules 7 to 14. All in one line until slice 2                          | The pool of RFC 16          |
| 2   | The line of a request, the seal of a sign-in, and the answers: rules 1 to 6 and 15 to 17 | 1, RFC 58 (one transaction) |
| 3   | Requests in progress: rules 18 to 21                                                     | 2                           |
| 4   | The switch                                                                               | 2, RFC 63 (`sys_switch`)    |
| 5   | Jobs: rule 22                                                                            | 1, the worker               |

**How it is proven,** on both databases, with four servers: the first criterion of S-056.1; fifty changes of one record beside a quiet company; and three times too much for 60 seconds. There, 95 % of what the server can do with these rules is still finished, refusals take less than 300 ms after the first 2 seconds, and 5 seconds later everything is as before. And a server that one company has filled with 1,000 calls that wait for another server: a second company, which had not asked before, is not refused.

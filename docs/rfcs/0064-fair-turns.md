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

1. Each company has a line of its own for connections. All who are not signed in share one line, over all companies, and are treated like one company. So are all whose sign-in this server has not seen yet, in a third line. What the app does by itself, such as making the months of its history, has a line of its own that takes turns, and never counts as a second line.
2. The line is chosen without the database, from what the server remembers and from a seal. A token carries its company and a seal ([RFC 39](./0039-tokens.md) rules 1 and 2). One with a wrong seal is refused without a turn. The secret in the cookie of a sign-in gets a seal too, made for this purpose alone, so that it can never be one of a token.
3. For 10 minutes, a server remembers what it heard last about a token or a sign-in: in which companies it counts, and in which not. It keeps that as a hash, for at most 100,000, and those that were quiet longest go first. Of one sign-in it keeps at most 20 companies. In an app with many companies, it keeps in their place the names by which the requests of this sign-in named a company, 20 at most as well ([RFC 36](./0036-answering-requests.md) rule 16). One that has no right seal and does not count is not kept, so that nobody can push out the others with invented ones. What is remembered comes before the seal:

   | What the server knows                                                  | Line                                |
   | ---------------------------------------------------------------------- | ----------------------------------- |
   | It counts in this company                                              | That of the company                 |
   | It has ended, was stopped, or its member is not active in this company | That of those who are not signed in |
   | Nothing yet about this company, and the seal of the sign-in is right   | That of new sign-ins                |
   | Nothing yet, and it is a token with a right seal                       | That of its company                 |
   | Nothing yet, and the sign-in has no right seal                         | That of those who are not signed in |

4. What is remembered chooses a line and nothing else. Who asks and what they may do is read from the database each time.
5. **As long as a server knows nothing about a token, or about a sign-in in this company, only one request of that token or sign-in asks the database at a time,** over all companies. The others wait for what that one hears, and then go into the line of rule 3. If it is refused without having heard anything, the next one asks at once. While they wait, up to 20 of them count for the line in which the first one stands (rules 18 and 19), and any more for those who are not signed in. So a member who comes to a new server gets in, however many strangers there are. And a token that was stopped, or a sign-in that has ended, takes one turn on each server and then none of its company or of the newcomers any more, however often it asks.
6. A signed message counts for its company once the signature is right, and before that for those who are not signed in. A message with a right signature ([RFC 58](./0058-routes.md)) waits like a sign-in that is new here while its company is looked for, and then in the line of its company. For a sign-in, what the server remembers of it says the line, also in an app with many companies ([RFC 36](./0036-answering-requests.md) rule 16).

### Who is next

7. A free connection goes to the line that has the fewest connections now. If two have equally few, it goes to the one that got its last turn longer ago. Within a line, first come, first served.
8. A line that has a connection already gets another one only while fewer than four fifths of `max` are in use, rounded down. So with 10, the last two are only for lines that have none, and stand idle if there is no such line. It is `max` that counts, not how many are open at the moment. This holds only while there is a second line. For these two connections, that is another company that asked for one within the last 60 seconds, or a stranger or a new sign-in that waits for one or has one right now. Whoever is alone gets all of them.
9. A request that had a connection before goes to the front of its line, so that work that has begun is finished first.
10. The sign of life, the time and the switches use the connection that stands beside the pool (RFC 63), and wait for nobody. The two statements with which a server compares its counts once a second (RFC 60) go before all lines. Every other statement for a limit stands in the line of the request that causes it: the tries of a password, and the first look at a limit by the hour.
11. Nothing that runs is broken off for somebody who waits.

### When it is refused

12. Whoever waits 2 seconds for a connection is refused, as today. The time that a request waits by rule 5 is part of these 2 seconds.
13. **Whoever comes new waits 200 milliseconds at most if they would probably wait for more than 1.8 seconds.** The probable wait is worked out when they come, from what happened since the line was last empty, and of that at most the last second. In the first 200 milliseconds after it was empty, nobody waits shorter.

    ```
    probable wait = how many wait in the line × that time ÷ connections that the line got in that time, at least 1
    ```

    Once the short wait has begun, it goes on until the probable wait is below 200 milliseconds, the line is empty, or rule 14 no longer holds. Jobs in the line do not count for this, and neither they nor requests of rule 9 wait shorter.
14. Rule 13 needs a database that has worked evenly for a second: in the last second, there were never more than 200 milliseconds in which no line got a connection. Otherwise the database may be the cause. Then everybody waits 2 seconds, and [RFC 16](./0016-connections-and-transactions.md) rule 5 finds out. So after a standstill too, nobody is refused early for a second. Until then, the probable wait would come out much too long.
15. The answer is `limit.exceeded` with the limit `core.turns` if another company asked within the last 60 seconds, and the own line has at least half of the connections, or more than another one that waits. It is the same for a company that is slowed down. Otherwise it is `system.busy`. For those who are not signed in and for new sign-ins, it is always `system.busy`. If the code of a route without `writes` had begun already, or an action of the request may be saved, the answer is `system.outcome_unknown`, as [RFC 36](./0036-answering-requests.md) rule 38 says for a request that is broken off, so that no program sends it again by itself.
16. `Retry-After` is a random whole number from 1 to 5, and from 2 to 10 under rule 13. So not all come back at once.
17. The answer names no other company and no number of one.

### How much at once

18. A server has at most `core.requestsAtOnce` requests in progress, from 10 to 100,000 and normally 1,000. If it runs several processes, they share that number ([RFC 73](./0073-several-processes.md) rule 6). The next one gets `system.busy` at once. But a line with fewer than 20 in progress still gets in, until there are a tenth more in all. So nobody is shut out because another one filled the server first. This protects the memory, also from requests that need no database.
19. While another company asked for anything within the last 60 seconds, one line has at most half of these. That holds also for a line with fewer than 20, so with `requestsAtOnce` 10 it is 5. The next one gets `limit.exceeded` with the limit `core.requestsAtOnce`, or `system.busy` as in rule 15.
20. A request is in progress until its answer is over and its code has ended, and never for longer than 30 seconds after its answer is over.
    - The answer is over when its last byte is sent or the connection is gone. If bytes wait to be sent and the other side takes none of them for 2 minutes, the connection is cut. Not sooner: the system says only in steps of a megabyte or more that something was taken, and somebody who reads 30 KB a second would be cut in the middle.
    - The code has ended when the function of the route or the edge and the rules around it have returned or thrown. What they leave behind without waiting for it does not count.
    - It has also ended as soon as the framework holds a question of it for good, because the caller has left ([RFC 58](./0058-routes.md)). Such a function never returns.
    - After the 30 seconds, the log gets a warning with the name of the route or the edge, once a minute for each.

    So nobody fills the memory with slow calls that they hang up, one thousand after the other. An answer that is a stream, such as live updates, counts from its first byte on in a number of its own, ten times as large, and rules 18 and 19 hold there too. If that is full, there is no stream. The handler has run by then, so the last part of rule 15 gives the answer. `/.ready` is always answered, and does not count.
21. Rules 18 and 19 are checked as soon as the line is known, before who asks is looked up and before the body is read. If the line changes later, such as when a new sign-in turns out to be of Acme, the place moves to that line and is not checked again.

### Several requests on one connection

24. **Of one connection, one answer is worked on at a time.** HTTP/1.1 lets a program send the next request before it has its answer, and the answers have to come in the same order. One that comes while an answer before it is not over waits for its turn: it has no place, no line, and none of its code runs. It begins as soon as the answer before it is over, also if the code of that one still runs (rule 20). Only then its own times begin, such as the 30 seconds for an answer.
25. **At most 2 requests of one connection wait, and one with a body for at most 10 seconds.** With one more, or after that time, the connection is cut, and with it the answer that runs. A refusal would not help: it had to wait behind the same answer, and would need memory for as long. And while a body waits that nobody reads, the server does not notice that the caller has left.
    When the app stops, those that wait never begin, and the stop does not wait for them.
26. This counts for the connections of our own server. Inside another server, such as Express, it counts for the requests that our app gets, also if the answer before them is not ours. With `fetch` there is no connection, and the program around the app has to see to it.

### Jobs, and the switch

22. A job stands in the line of its company, behind the requests. While jobs wait there, every tenth turn of the line is for one of them. So they are slow and never stand still. If it gets no connection within 2 seconds before its code begins, it is put back, and this does not count as a failed try. Later it does ([RFC 43](./0043-jobs.md) rule 57).
23. A company that is slowed down has one connection and 20 requests in progress on each server at most, and never one of those of rule 8. The switch is a row of `sys_switch` (RFC 63), so it works on every server within 5 seconds.

### Reading beside changing

27. **In a line, neither of the two kinds of work gets more than half of the connections while the other one waits.** The kinds are changing, a transaction that can write, and reading, every other one. If a line gets a connection, and with it the kind of the next in line would have more than half of what the line then has, rounded up, the connection goes to the first of the other kind that waits. So a thousand people who want the same tent do not take the list of tents away from everybody else.
28. Rule 27 comes before "first come, first served" and before rule 9. Within one kind, both still hold.
29. For the half, a job counts by what its connection does. When it is a job's turn stays as rule 22 says. At any other turn, no job is taken for the half, and it does not count as one that waits. Otherwise a long import would take half of the connections from the people of its own company.
30. The probable wait of rule 13 is worked out for each kind by itself: how many of this kind wait, and how many connections this kind got since nobody of this kind waited. In the first 200 milliseconds after that, nobody of this kind waits shorter. Otherwise a long line of changes would make a reader wait shorter, although they are nearly there.

## What it costs

We calculated 60 seconds with 10 connections and requests that hold one for 40 ms on average, so 250 a second at best. **No database was used:** it shows who gets a turn, not how fast a server is.

| Case                                                    | Today                    | With these rules                      |
| ------------------------------------------------------- | ------------------------ | ------------------------------------- |
| Birch alone, 10 requests a second                       | 95 of 100 within 122 ms  | The same                              |
| Beside it, Acme with 2,500 a second                     | 9 of 10 of Birch refused | None refused, 95 of 100 within 131 ms |
| Beside it, Acme changes one record, 3 seconds each time | 8 of 10 of Birch refused | None refused, 95 of 100 within 195 ms |
| Acme's own refusals                                     | After 2 seconds          | After 0.2 seconds                     |
| Acme alone with 750 a second: finished, and the middle  | 251 a second, 2.0 s      | 252 a second, 0.23 s                  |

For rule 27, we calculated in the same way, with the code of the lines and 10 connections. A booking holds its connection for 4 ms, and for the last 1.7 of these also the row of its tent. A list takes 5 ms.

| Within 10 seconds                                   | Refused before     | Refused with rule 27          |
| --------------------------------------------------- | ------------------ | ----------------------------- |
| 100 lists a second, beside 900 bookings of one tent | 52 of 100 lists    | No list                       |
| The same with 200 bookings that take 20 ms each     | 93 of 100 lists    | No list                       |
| 50 bookings a second, beside 3,000 lists            | 65 of 100 bookings | No booking                    |
| 200 bookings and 400 lists a second                 | None               | None, and nobody waits longer |

- **Whoever asks too much pays for it.** In the first case, as many bookings are refused as before. In the third, 33 of 100 lists are, and before it were 32.
- **A line with one connection** gains nothing by rule 27: there is nothing to divide.
- **Slow changes still take their time.** No connection is kept free. As soon as nobody waits to read, changes can take all of them again. If each holds its record for 3 seconds, 25 of 100 lists are still refused, and before it were 85. With 300 milliseconds, none is.
- **A route that changes something looks first who asks,** and counts as reading for that moment. With 900 bookings a second, no list is refused by this either. With 2,500, 37 of 100 are.
- **The fifth that is kept free is a fifth less for the busy ones.** It stands idle as long as every company that asks has a connection, also with two busy companies. Beside Birch, Acme finished 192 requests a second in place of 240. Without it, a quarter of Birch's requests fail in the third case. This is the most expensive choice on this page, and only a full server pays it. Whoever wants it back sets `core.databaseConnections` from 10 to 13.
- **In an app with one company, nothing is kept free for a new sign-in.** Somebody signs in nearly every minute, and otherwise the last two would nearly always stand idle. With 240 requests a second and one sign-in every 20 seconds, 16 of 100 requests of the company were refused, and now none. A sign-in gets the next connection that is free, after 10 ms in the middle in place of 5. But if ten people change the same record, 3 seconds each, and hold all ten, a third of the sign-ins are refused after 2 seconds, and other requests of the company as well. With a second company at work, two stay free for the sign-ins too.
- **A refusal costs time of the processor,** which the calculation above leaves out. Measured at one server whose processor was the limit, a refusal cost about a sixth of an answer: 0.34 of 1.98 ms on PostgreSQL, and 0.37 of 2.31 ms on MariaDB. With a third too much, 97 and 96 of 100 of what it can do were finished. With three times too much, it was 52 and 58, and without these rules 66 and 52. But without them, half of the answers took longer than 2 seconds, and some 20.
- **Right after a start, one company can have more than its half.** The server knows none of its sign-ins then. They come in as new ones, move to the company, and make room for the next (rule 21). Another company still gets in by rule 18.
- **Code can go on without being counted:** what a function starts beside a question that is held, such as with `Promise.all`, and what takes longer than 30 seconds after its answer. If such code counted for as long as it runs, a program that does not answer would fill the server with calls for which nobody waits any more.
- **A short wait hits a short wave as well.** For three seconds, three times too much is asked, and before and after it a few. Of all requests, 30 of 100 are refused, and 21 with a wait of 2 seconds for everybody.
- **Programs that ask again at once hear "no" more often.** If 700 callers ask again as soon as they have their answer, each waits for 1.5 seconds, and nobody is refused. With 1,000, the wait would be 2 seconds. Then 9 of 10 tries are refused after 0.2 seconds. 476 requests a second are finished in place of 510, and what the refusals themselves cost is not in this number. The probable wait is only an estimate: 800 callers would all be served, after 1.7 seconds, and are refused in the same way as 1,000. `Retry-After` tells such programs to wait.
- **With very many companies, the short wait comes a little less often.** With three times too much from 250 companies, 13 of 100 refusals still take 2 seconds, because each line is often empty.
- **Each server counts for itself.** With four servers, Acme has its share on each of them. To count together would cost a question for each request.
- **While strangers ask too much, it is hard to sign in.** Whoever is not signed in yet stands in the same line. An invented cookie is enough for that. Those who are signed in notice nothing.
- **`limit.exceeded` tells a company** that another company used the same server within the last minute. It does not say which one.
- **Many small companies that all ask too much** share equally, and each is refused something. Fairness brings no more connections.
- **A program that sends several requests ahead on one connection** gets its answers one after the other, and no longer all at the time of the slowest. It loses the connection if more than 2 wait. Such programs are mostly tools that measure.
- **Code that computes for a long time** stops everybody on the server, whatever the lines say. JavaScript does one thing at a time. The warning for this comes with the logs and numbers.
- **Memory:** a hash and a few numbers for each sign-in, about 20 MB at most.

## What we did not choose

| Instead                                                                       | Why not                                                                                                                                                                                                         |
| ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A small fixed number of requests in progress as the main limit                | It counts requests that only wait for another server. 50 slow calls to an AI service would close the app while the database has nothing to do. Here, 1,000 only protects memory                                 |
| "At most half for one company"                                                | With three busy companies, the first two would have everything. Fewest first gives half with two, a third with three                                                                                            |
| A limit for those who wait for one record                                     | The record is known only in the middle of the transaction, and a counter for invoice numbers has the same effect. Rule 8 protects the others from both, and rule 27 the colleagues who only read                |
| Waiting for a tent before taking a connection, in a line for this one tent    | It would order those who wait, and give out no tent sooner. Rule 27 is enough for everybody else, and holds for each kind of change, also where nobody can see before which record it wants                     |
| Half for reading alone, and nothing for changing                              | Then many who read keep out the few who change: 65 of 100 bookings in the calculation above                                                                                                                     |
| A line with a fixed length                                                    | The right length depends on how fast the database is today. Time does not                                                                                                                                       |
| A short wait as soon as somebody waited at every moment of the last 2 seconds | Also true when everybody is served soon. With 200 callers who ask again at once, 42 of 100 were refused, and before nobody was                                                                                  |
| A short wait once those who are served have waited for more than 1 second     | It ends itself, because short waits make the others short. With three times too much, half of those who were served still waited for 1.9 seconds                                                                |
| Several requests of one connection at the same time                           | Somebody opens a stream and sends 1,000 requests behind it. Node.js begins them all, and each keeps its place for as long as the stream lasts, although it is done. Browsers, proxies and `fetch` never do this |
| `maxRequestsPerSocket` of Node.js                                             | It counts all requests that a connection ever had, and not those at the same time. A proxy that uses one connection again and again would lose it, and the hole would stay                                      |
| To give the place back once an answer is done but waits                       | Finished answers would pile up in the memory, and nobody would count them                                                                                                                                       |
| To break off what runs                                                        | Work that is nearly done would be lost, and done again                                                                                                                                                          |
| Redis for one count over all servers                                          | A second system that has to run, for a better number than anybody needs here                                                                                                                                    |

## What changes in other pages

- [S-056.1](../specs/S-056-too-much-at-once.md): a request can be refused after 0.2 seconds and not only after 2 (rule 13). Somebody whom a server does not know yet has a line of their own, beside the strangers (rule 3). A token that has ended counts for its company only until a server knows that. S-056.2: `core.turns` names no value that is allowed, because it depends on who else is there.
- [RFC 16](./0016-connections-and-transactions.md) rule 5: the 2 seconds can be 200 milliseconds (rule 13).
- [RFC 36](./0036-answering-requests.md) rule 12: step 9 is this page, and its limits for requests come before step 6. Rule 36: `Retry-After` is as in rule 16.
- [RFC 45](./0045-signing-in-with-a-password.md) rule 26: the secret of a sign-in has a seal (rule 3), made with the key of the tokens. It is still found by its hash. If the key of the seal ends, sign-ins go on: each stands with the strangers once on each server, and is remembered after that. Rule 28 there, and [RFC 39](./0039-tokens.md) rule 8, say that nothing is kept for the next request. What rule 3 keeps is the exception, and it decides about the line alone.
- An isolated company has its own connections, and [RFC 35](./0035-workspaces.md) rules 25 and 26 stay. Rules 9, 12 to 21, 23 and 27 to 30 hold there too.
- Limits by the minute are in [RFC 60](./0060-around.md). Who causes the load, and other limits for one company (S-056.3), come with the numbers of a running app. Limits for records (S-056.4) are a design of their own.

## Order of building

|     | Slice                                                                                    | Needs                       |
| --- | ---------------------------------------------------------------------------------------- | --------------------------- |
| 1   | Lines in the pool: rules 7 to 12. All in one line until slice 2                          | The pool of RFC 16          |
| 2   | The line of a request, the seal of a sign-in, and the answers: rules 1 to 6 and 13 to 17 | 1, RFC 58 (one transaction) |
| 3   | Requests in progress: rules 18 to 21                                                     | 2                           |
| 3b  | One answer at a time on a connection: rules 24 to 26                                     | 3                           |
| 4   | The switch                                                                               | 2, RFC 63 (`sys_switch`)    |
| 5   | Jobs: rule 22                                                                            | 1, the worker               |
| 6   | Reading beside changing: rules 27 to 30                                                  | 2                           |

**How slice 6 is proven,** on both databases with 10 connections: many book one tent without a pause, and beside them somebody asks for a list 20 times a second. No list is refused. Then the other way round. How many bookings a second there were before and after stands in the pull request.

**How it is proven,** on both databases, with four servers: the first criterion of S-056.1; fifty changes of one record beside a quiet company; and three times too much for 60 seconds, once from one company and once from 250. There, 95 % of what the server can do with these rules is still finished if the connections are the limit. If the processor is the limit, that holds for a third too much, and three times too much is measured and written down. A refusal costs at most a quarter of the time of an answered request. And after the first 2 seconds refusals take less than 300 ms, with 250 companies 8 of 10 of them, and 5 seconds later everything is as before. And a server that one company has filled with 1,000 calls that wait for another server: a second company, which had not asked before, is not refused. Of 500 callers who ask again at once, nobody is refused, and nobody is refused early after the database stood still for 1 second. And while a stranger keeps the line of those who are not signed in full, it is measured how often somebody can still sign in.

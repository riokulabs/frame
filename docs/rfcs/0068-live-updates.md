# RFC 68: Live updates

Status: accepted

Stories: S-108.6, its last two points

Decisions used: CON-12, DAT-13, AUT-02, OPS-02

## What a developer writes

Ana has a project open. When a colleague sends an invoice in it, her page shows it, without asking again:

```ts
// routes/live.ts
import { id, route } from "@riokulabs/frame";

export const invoices = route("GET /projects/:project/live", {
  params: { project: id("project") },
  handle: ({ params, data }) => data.invoice.changes({ where: { project: params.project } }),
});
```

```js
// In the browser. Nothing to install.
function listen() {
  const live = new EventSource("/projects/7f3a.../live");
  live.addEventListener("ready", () => loadInvoices()); // Also after each reconnect: what was missed is simply read.
  live.addEventListener("change", ({ data }) => loadInvoice(JSON.parse(data).id));
  live.addEventListener("gone", ({ data }) => removeInvoice(JSON.parse(data).id));
  live.onerror = () => live.readyState === EventSource.CLOSED && setTimeout(listen, 10_000);
}
```

In NestJS this is `@Sse()` with an `Observable`. The developer emits an event wherever an invoice is saved, brings it to the other servers with Redis, and filters for each listener what they may see. Whoever forgets the filter tells Ben. Here, nobody emits anything, and each listener hears only of what they could read at this moment.

**A message has an ID and a version, and never a value.** The page reads the record as always, with its own rights.

## Rules

### What code asks for

1. `data.<collection>.changes({ where })` takes `where` as `find` does (RFC 61). Without `where`, it is about every record that the listener may read. Any other key throws a `TypeError`.
2. It gives an object that only a route can hand on, as its whole answer. The route is a `GET` for members, without `writes`. `runsAs` and a route of a plugin are allowed.
3. Everywhere else, `changes` throws a `TypeError`: in an action, a job, a hook, a service, `load`, a rule around a route, a route for anyone, and one for signed messages.
4. `core.member` has no `changes`.
5. A `HEAD` request gets the status and the headers, and nobody listens.

### The answer

6. Before the first byte, the question of rule 20 is asked once. If it is refused, the answer is the refusal that `find` would give, with its status.
7. The answer has the status 200, `Content-Type: text/event-stream; charset=utf-8`, `Cache-Control: no-store` and `X-Accel-Buffering: no`.
8. It begins with `retry:` and a random whole number from 1,000 to 5,000. So browsers come back spread over some seconds, however their stream ended.
9. These are all messages:

   | `event`  | `data`                          | When                                                                        |
   | -------- | ------------------------------- | --------------------------------------------------------------------------- |
   | `ready`  | `{ "gone": true }`              | First of all, and by rule 25. The page reads again everything that it shows |
   | `change` | `{ "id": "...", "version": 4 }` | A record is new, back or changed, and the listener may read it              |
   | `gone`   | `{ "id": "..." }`               | A record is no longer among those that the listener asked for               |

10. `version` is the one that the record has when the question is asked. It can be higher than that of the change.
11. A message can come twice, and also for a change that the page has read already. One look (rule 14) gives one message for a record at most.
12. No message has an `id:`. Nothing goes on after a gap: `ready` comes again, and the page reads.
13. Every 15 seconds after its beginning, a stream gets a line that is a comment, whatever happens in the app.

### How a server hears of a change

14. Once a second, a server looks what was saved in the companies to which somebody listens there: one question for each database, however many listen, and more only when much was saved. If nobody listens, it asks nothing.
15. It reads `sys_change`, by the index over company and commit. There is no new table and no new index, and a save writes nothing more. The question goes over the connection beside the pool (RFC 30 rule 34), so no request waits for it.
16. By the clock of the app, each look goes back 10 seconds in the time of the commit's ID, and every 15 seconds one goes back 90 seconds. It starts from the last look that succeeded. A change that was told already is not told again. An action has 5 seconds for all its tries (RFC 23 rule 10), so a slow one is seen late and not lost.
17. If nobody listened in a company before, one look is taken when the first stream begins there, before its question of rule 33. What it finds counts as told: the page reads it after `ready`. A save that was still open at that moment is told later, although its ID is older.
18. A look reads 1,000 rows in one statement, and goes on until it has all. The first statement asks for all companies. If it gives 1,000 rows, the next ones ask for a tenth of the companies, and for 10 at least: MariaDB sorts for each statement everything that it finds. The time at which the action began only picks the months, with an hour of room, because the ID of the commit is made a little later.
19. What a look gives stays in the server: company, collection, record, kind and the names of the changed fields. It goes only to the streams of the same company.

### Who hears of it

20. **The question.** For the changed records, it is asked again which of them the listener finds, with the `where` of the stream, in their company, and with the rights that count for `data` in this route. It has the way of `find`, so hidden records and refused fields are the same. Comparisons with the time, such as `lt(today())`, count from the moment of the question.
21. A new record, and one that is back from the trash, gives `change` if the question finds it.
22. Of any other changed record, `change` is sent only if the question finds it and the listener may read at least one of the changed fields on it. Otherwise nothing is sent: a message would tell that something hidden changed, and when. A field that this release does not know counts as one that they may not read.
23. The question is asked in a transaction that begins after the look. So whoever lost a right before a change was saved never hears of that change.
24. Nothing is sent to a listener, and nobody else learns, that something was left out: no message, no count, no pause, no other time for rule 13, and no end of the stream (rule 30).
25. If a stream would get more than 100 messages at once, it gets `ready` in their place. Only messages for this listener count. What rules 35 and 36 say of the remembered IDs happens all the same. If a look by rule 14 takes longer than 5 seconds, because much was saved or the database is slow, nobody knows what was missed. Then every stream of the companies in this look gets `ready` if its listener may go on, also where nothing was saved. It says only that the database was slow.
26. `ready` by rule 25 comes at most once in 10 seconds. Until then the changes are kept, and one `ready` stands for all of them.

### Who may go on listening

27. **The look at the listener** has four parts, and each reads and changes nothing, so it makes no sign-in longer:
    - the check of who asks (RFC 36 rule 22), with the cookie or the token that opened the stream, still gives the same asker
    - the company is still found, as for a request. What a server remembers of a company counts here too (RFC 35 rule 12)
    - the member is still active, and has one of the `roles` that the route names, if it names any
    - the records that the request named, and that the route looked up before its code ran (RFC 58), are still there for the same readers. So whoever lost the project in the address hears nothing more, also with `runsAs`

    The cookie or the token stays in memory for this, as that of a request: it is in no log, in no error, and nothing that code gets.
28. It is done after the look of rule 14 and before anything is sent. So whoever signed out, or whose token was stopped or ended, before a change was saved never hears of that change.
29. It is also done every 60 seconds after the beginning of each stream, whatever happens in the app, together with the question of rule 20 for all remembered IDs (rule 33), or for no record if there are none. So a stream without messages ends too.
30. If one part says no at a change, or the question is refused, nothing is sent for what changed until then, also if the right is back later. Whether the stream ends is decided at the next time by rule 29 alone: if one part says no there, it ends without a word. So its end does not tell when something was saved. The browser comes back, and hears the refusal as an ordinary answer.
31. If it cannot be done, because a database does not answer or the check of who asks says `system.busy`, that is no "no". Nothing is sent until it is done. If that is so at two times of rule 29 in a row, the stream ends at the second.
32. Every stream ends after a random time between 10 and 15 minutes. So the rules around the route, its `params` and everything else are tested anew, and what a look missed is read.

### `gone`

33. When a stream begins, the server remembers the IDs that its question finds, 1,000 at most, with 16 bytes for each. This comes after the stream is among those of rule 14 and before `ready`.
34. If there are more, nothing is remembered, `ready` says `"gone": false`, and `gone` is never sent.
35. A record that a later question finds is remembered too, also if rule 22 sends nothing. If they become more than 1,000, the stream ends at its next time by rule 29, and the next one begins by rule 34. Until then no more are remembered.
36. **`gone` comes only at the times of rule 29.** It is sent for each remembered ID that the question no longer finds then: the record was deleted, does not fit `where` any more, or is hidden now. It does not say which. The ID is forgotten with it.
37. If the question does not find a changed record, nothing is sent at that moment, also if its ID is remembered. The listener may have lost it long before, and the moment would tell them that somebody changed it. So `gone` comes up to a minute late, and tells nothing about when.

### Limits

38. The places for streams are those of RFC 64 rule 20, with its rules 18 and 19: ten times as many as for requests, and at most half of them for one company while another one is there. If there is none, the answer is `system.busy` or `limit.exceeded`, as those rules say. There is no limit for a session.
39. For the streams of a company, a server does one thing at a time: a look at a listener (rule 27) or a question (rule 20). Each stands in the line of the company behind its requests, as its jobs do (RFC 64 rule 22), in every database that it asks. So these streams have one connection of a server at most, and never one of each database at once. What is asked for several listeners goes together, and each hears what they would hear alone:
    - Listeners share the question of rule 20 if they ask for the same collection with the same `where` and its values, about the same changes, at the same moment, and have the same roles, side by side (RFC 22 rules 52 to 54). Whoever has a rule that names the member is asked about alone.
    - The checks of rule 27 ask for up to 200 listeners in one statement: the sign-ins, the tokens, the members with their roles. The records that a request named are looked up in groups too, by the same rule. Each check is the one that a request takes, with a list in place of one.
    - All of it stands behind the look of rule 14, in this order: who asks, the member with their roles, the named records, the question. Whoever loses a role after it was read there can still hear of what was saved before the loss, and never of what is saved after it.
    - If a question takes too long, it is asked again for each group by itself. Only the streams of the slow one hear nothing. They are not asked about again, and end at their next time by rule 29: the browser comes back and reads all. So one slow filter does not silence a company. The other questions of a look go by IDs. If one of them takes too long, it cannot be done, as rule 31 says.
    - A shared answer counts for one look and is then gone. What rule 33 remembers belongs to each stream alone.
40. If this is slower than the changes, messages come later, and one message stands for several changes.
41. While a browser has not taken the last message, nothing is asked for its stream. What changed meanwhile is asked for afterwards, and after 60 seconds the stream ends. How much changed has no part in this: it would tell of hidden records.

### When a server stops

42. Its streams end when it takes no new connection any more (RFC 36 rule 37): 5 seconds after a stop is asked for, and at once in development. By then, `/.ready` has sent new requests to the others. So a stream never holds up a stop.
43. After an error that nobody caught, and with a second `stop()`, they end at once.

## Types and files

```ts
interface ReadCollection {
  // beside find, get and the others
  changes(question?: { readonly where?: Where }): Changes;
}
/** What a route hands on. It has nothing that code can read. */
interface Changes {
  readonly [listening]: true;
}
```

`Where` knows the fields of the collection, as in `find`. The type of `data` has `changes` only in a route.

```text
packages/core/
  contracts/src/live/          Changes
  database/src/live/           live.ts (rules 15, 18 and 19)
  data/src/live/               heard-by.ts (rules 20 to 22 and 39)
  runtime/src/live/            watcher.ts (14, 16, 17)   listener.ts (25 to 37, 41)   messages.ts (7 to 13)
                               updates.ts (28)   together.ts (39)
  runtime/src/run/             look.ts (27, 39)
```

## Errors

| Code                                                   | When                                                                                              |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| as for `find`                                          | The first question is refused (rule 6)                                                            |
| `system.busy`                                          | No place is free (rule 38), or the database does not answer (rule 6)                              |
| `limit.exceeded`, with the limit `core.requestsAtOnce` | The company has half of the places, and another one is there (rule 38)                            |
| `system.unexpected`, and the log says what to change   | `changes` where it cannot be (rules 3 and 4), or with a wrong key, or as a part of another answer |

If something fails after the first byte, the stream ends. A fault of the server stands in the log with the name of the route, once a minute at most for each route.

## What the guide has to say

- **A browser gives up after an answer that is not 200,** such as 503 while a server is full or 502 of a proxy during a release. It comes back by itself only if a stream ends or the connection breaks. That is why `onerror` stands in the example. Whoever is signed out gets 401 there, and the page can ask them to sign in.
- **Without HTTP/2, a browser has six connections to one address, for all its tabs together.** Each stream takes one of them. So a page opens one stream, and production has a proxy with HTTP/2 in front.
- **A proxy must wait longer than 15 seconds** before it cuts a quiet connection.
- **What does not come by itself:** a change of another record that decides who may see this one, such as the team of a project, a new role, a comparison with the time that fits since midnight, and a record that comes into view because of a field that the listener may not read (rule 22). The page has it after the next `ready`, 15 minutes later at most.
- **With `runsAs`,** the listener hears of whatever the role may read. `where` narrows it, as with `find`.
- **A record that is gone** leaves the page up to a minute later. Until then, opening it gives 404.
- **A rule around the route with code of its own,** such as "only while the contract runs", is asked again only when the stream ends, 15 minutes later at most.

## How to test

Two servers, both databases, two companies.

| Rules      | What the test shows                                                                                                                                                                                                                                                                                                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 14 to 19   | Saved through one server, told by the other within 2 seconds. A transaction that ends 5 seconds after its ID was made is told once. With nobody listening, no question is asked                                                                                                                                                                        |
| 20 to 26   | **(S)** Ana's change: the streams of Ben, who may read no invoice, of somebody who sees only their own, and of Eve in another company have the same bytes as without it. The same for a field that the listener may not read                                                                                                                           |
| 27 to 32   | **(S)** One case each: signed out, the sign-in ended, the password changed, the token stopped, ended and replaced, the role lost, a role of the route lost, the project in the address lost (also with `runsAs`), the member removed. Then a change is saved: not one byte of it arrives, and the stream ends at the same second as without the change |
| 33 to 37   | **(S)** Deleted, moved to another project, hidden: `gone` for who could see it, nothing for all others. The right to a record was lost first, and then the record is changed: `gone` comes at the same second as without the change                                                                                                                    |
| 38         | A company with half of the places hears `limit.exceeded` while another one is there, and `system.busy` if all are taken. What was given back can be taken again                                                                                                                                                                                        |
| 39         | **(S)** Many listeners together hear what each hears alone (RFC 22 rules 52 to 54). One question that takes too long: all others hear                                                                                                                                                                                                                  |
| 40 to 43   | A browser that reads nothing. A stop with an open stream takes no longer than one without                                                                                                                                                                                                                                                              |
| To measure | 1,000 people listen in one company while an invoice changes each second. 100 busy companies, 90 seconds back. Marks: 95 of 100 messages within 2 seconds, less than a tenth more work for the database, and no request waits noticeably longer                                                                                                         |

## What we did not choose

- **An ordered feed (RFC 63 section 2).** Three tables and a row for each save, for positions that a page does not need: it reads again. Webhooks need the order, and bring the feed. [ADR 12](../decisions/adr/0012-live-updates-read-the-history.md) has the reasons.
- **`NOTIFY`.** Faster than a second, but MariaDB has none, and behind PgBouncer it does not arrive.
- **The values in the message.** One question less for the page. But then each listener needs their own form of the record, and a mistake there shows data and not only an ID.
- **To remember what a listener may see, and to ask again only when a role changes.** Far fewer questions. But rights hang on other records too, and a signal that is lost would keep a right alive.
- **`gone` at once, as soon as a remembered record changes.** Faster by up to a minute. But whoever lost a right five minutes ago would hear when each of these records changes.
- **`gone` from the old values in the history,** without remembering IDs. It would have to work out what somebody could see before the change, with rights and records that are different by now.
- **WebSocket.** Pages only listen here. Changes go the way of every other request.

## Left out

Several collections in one stream, open routes, REST, a client for the browser, going on after a gap, webhooks, and who else is looking at a page.

## Changes

- 2026-12-26, rules 14, 15, 17 and 18, and the files: the question of a look stands in `database`, because a session of `data` belongs to one company. It asks for fewer companies at once when much was saved: 99,000 rows of 100 companies took 4.6 seconds on MariaDB, and take 1.4 with 10 at a time.
- 2026-12-26, rule 39: how listeners share a question, and how they are checked together. One by one, a change for 1,000 listeners took 6 seconds on PostgreSQL and 8.5 on MariaDB.

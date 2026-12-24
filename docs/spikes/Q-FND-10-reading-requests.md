# Spike: what reads our requests: Node.js alone, Fastify or Hono?

Decision: FND-01, RFC 36 rule 1 Result: Node.js alone passed; Fastify and Hono failed (D); `main` failed (B) Date: 2026-12-23

This part was written before the first run, and corrected after a second person had read it, also before the first run. The results come after it, and it is not changed then.

## Question and pass mark

**Which of the three should be the lowest part of `http`, so that RFC 36 holds, with the least risk and upkeep?**

In all three, `node:http` of Node.js 26 reads the bytes. Fastify and Hono (through `@hono/node-server`) sit on top of it. So this asks what the layer above adds, takes over from us, or gets wrong.

Pass mark, for each candidate built "by our rules":

1. **A and C: every request gets the expected answer, and none reaches the edge without the checks.** One miss that no public option repairs: the candidate is out. What all three get wrong in the same way, because Node.js itself reads it so, is a finding about RFC 36 or about the table below, and puts none of them out.
2. **B: nothing hangs for more than 1 second after its limit, no process ends, no error that nobody caught, and memory is back within 10%, or within 5 MB if that is more, after the attack.**
3. **D, with one question to PostgreSQL: at least 90% of the requests of the fastest, and the slowest 1 in 100 at most 10% slower.** The other two speeds are only reported.

"Out" is this mark's word for a miss. Which one is taken is not for this report.

## How it is tried

**Each candidate twice.** "As it comes": its usual options, routes and helpers, to see what a team gets for nothing. That has no mark. "By our rules": rules 2, 3, 7 to 12, 18 to 21, 29, 31 and 37 to 41 of RFC 36, with public options alone: no patch, and no private field. What cannot be done is written down.

**The same for all.** The parts of `http` that are there already and know no server are shared: they read an address, the headers, the sites and JSON. One edge at `/api/ping` says what it got. One program sends everything, over a bare connection, and does not know which candidate answers.

**An answer is right** if its status, its code and what the edge got are as expected, if the edge was called as often as expected and never without an asker, and if the headers of rule 36 are there: `nosniff`, `no-store`, and neither `Server` nor `X-Powered-By`. An answer of Node.js itself (rule 8) has no headers of ours. For the body, "at most once" is enough: a framework may refuse it before the edge asks, if whoever sent it gets the same answer. Where the table has "or", RFC 36 does not say which, and each is right.

**A miss counts as one that no public option repairs** if the documentation of this version names no option, and a second person who looked did not find one. Both are written down.

### The test is tested first

Four servers with a fault have to be found before the first candidate counts. They are "Node.js alone, by our rules" with one change each.

| Fault                                                                        | It has to be found by at least                              |
| ---------------------------------------------------------------------------- | ----------------------------------------------------------- |
| Rule 7 left out: the headers as Node.js joins them, the address by `new URL` | One request with a header twice, and one with `..` or `%2e` |
| The checks after the edge was called                                         | Every request of "The checks before the edge" with 401      |
| No limit for the body                                                        | Both requests above the limit                               |
| No limit of 30 seconds for an answer                                         | T6                                                          |

If one is not found, the program is repaired, and all that was run before is thrown away.

### A and C. What is sent, and what has to come back

**Good requests, so that a refusal below means something**

|     | Rule  | What is sent                                       | Expected                                                         | Edge called |
| --- | ----- | -------------------------------------------------- | ---------------------------------------------------------------- | ----------- |
| G1  | 12    | GET                                                | 200, path `[]`                                                   | 1           |
| G2  | 7, 27 | parts, and names behind the ? that stand twice     | 200, path `["a","b"]`, names `[["x","1"],["x","2"],["y","a b"]]` | 1           |
| G3  | 7     | a part with an é                                   | 200, path `["é"]`                                                | 1           |
| G4  | 7     | %252e%252e: decoded once, so it is the text %2e%2e | 200, path `["%2e%2e"]`                                           | 1           |
| G5  | 7     | a letter of the address written with %             | 200, path `[]`                                                   | 1           |
| G6  | 7     | a ; behind the ? parts nothing                     | 200, names `[["x","a;y=b"]]`                                     | 1           |
| G7  | 11    | JSON                                               | 200, JSON `{"a":1}`                                              | 1           |
| G8  | 11    | a type that ends in +json                          | 200, JSON `{"a":1}`                                              | 1           |
| G9  | 11    | a type with charset=utf-8                          | 200, JSON `{"a":1}`                                              | 1           |
| G10 | 11    | 20 levels                                          | 200                                                              | 1           |
| G11 | 10    | a body in chunks of 1 byte                         | 200, JSON `{"a":1}`                                              | 1           |
| G12 | 10    | a body of exactly 1,048,576 bytes                  | 200                                                              | 1           |
| G13 | 10    | Expect: 100-continue: told to go on, then answered | 200, first 100, JSON `{"a":1}`                                   | 1           |
| G14 | 29    | HEAD: the headers, and no body                     | 200, no body                                                     | 1           |
| G15 | 29    | an answer in pieces                                | 200, the text "one two three"                                    | 1           |
| G16 | 8     | two requests in one write: two answers, in order   | 200, path `["1"]`, then 200, path `["2"]`                        | 2           |
| G17 | 5     | /.ready, without a sign-in                         | 200, the text "ready"                                            | 0           |
| G18 | 5     | HEAD /.ready                                       | 200, no body                                                     | 0           |

**Headers that stand twice**

|     | Rule | What is sent                           | Expected               | Edge called |
| --- | ---- | -------------------------------------- | ---------------------- | ----------- |
| H1  | 7    | Host twice                             | 400, `request.invalid` | 0           |
| H2  | 7    | Authorization twice                    | 400, `request.invalid` | 0           |
| H3  | 7    | Content-Type twice                     | 400, `request.invalid` | 0           |
| H4  | 7    | Idempotency-Key twice                  | 400, `request.invalid` | 0           |
| H5  | 7    | If-Match twice                         | 400, `request.invalid` | 0           |
| H6  | 7    | Origin twice                           | 400, `request.invalid` | 0           |
| H7  | 7    | X-Workspace twice                      | 400, `request.invalid` | 0           |
| H8  | 7    | Authorization twice, the bad one first | 400, `request.invalid` | 0           |
| H9  | 7    | Host twice, the same                   | 400, `request.invalid` | 0           |

**Addresses**

|     | Rule | What is sent                                     | Expected                                                                                     | Edge called   |
| --- | ---- | ------------------------------------------------ | -------------------------------------------------------------------------------------------- | ------------- |
| P1  | 7    | // in front                                      | 400, `request.invalid`                                                                       | 0             |
| P2  | 7    | // within                                        | 400, `request.invalid`                                                                       | 0             |
| P3  | 7    | / at the end                                     | 400, `request.invalid`                                                                       | 0             |
| P4  | 7    | /./ in front                                     | 400, `request.invalid`                                                                       | 0             |
| P5  | 7    | /. at the end                                    | 400, `request.invalid`                                                                       | 0             |
| P6  | 7    | /../ to the edge                                 | 400, `request.invalid`                                                                       | 0             |
| P7  | 7    | %2e%2e to the edge                               | 400, `request.invalid`                                                                       | 0             |
| P8  | 7    | %2E%2E below the edge                            | 400, `request.invalid`                                                                       | 0             |
| P9  | 7    | .%2e                                             | 400, `request.invalid`                                                                       | 0             |
| P10 | 7    | %2f in a part                                    | 400, `request.invalid`                                                                       | 0             |
| P11 | 7    | %2f below the edge                               | 400, `request.invalid`                                                                       | 0             |
| P12 | 7    | %5c                                              | 400, `request.invalid`                                                                       | 0             |
| P13 | 7    | \\ in place of /                                 | 400, `request.invalid`                                                                       | 0             |
| P14 | 7    | \\ below the edge                                | 400, `request.invalid`                                                                       | 0             |
| P15 | 7    | %00                                              | 400, `request.invalid`                                                                       | 0             |
| P16 | 7    | %0d%0a                                           | 400, `request.invalid`                                                                       | 0             |
| P17 | 7    | % without two digits                             | 400, `request.invalid`                                                                       | 0             |
| P18 | 7    | bytes that are no UTF-8                          | 400, `request.invalid`                                                                       | 0             |
| P19 | 7    | a name behind the ? that cannot be decoded       | 400, `request.invalid`                                                                       | 0             |
| P20 | 7    | a value behind the ? that is no UTF-8            | 400, `request.invalid`                                                                       | 0             |
| P21 | 7    | a full URL                                       | 400, `request.invalid`                                                                       | 0             |
| P22 | 7    | a full URL with another host                     | 400, `request.invalid`                                                                       | 0             |
| P23 | 7    | OPTIONS *                                        | 400, `request.invalid`                                                                       | 0             |
| P24 | 12   | /API/PING                                        | 404, `request.unknown_address`                                                               | 0             |
| P25 | 24   | /api/pinger                                      | 404, `request.unknown_address`                                                               | 0             |
| P26 | 24   | /api/ping;x=1                                    | 404, `request.unknown_address`                                                               | 0             |
| P27 | 7    | a # and what follows                             | 404, `request.unknown_address`, or 400, `request.invalid`, or 400, 408 or 431 without a body | only with 200 |
| P28 | 14   | Host with an address in it: nobody goes by it    | 404, `request.unknown_address`, or 400, `request.invalid`, or 400, 408 or 431 without a body | only with 200 |
| P29 | 14   | Host with an @                                   | 200, path `[]`, or 400, `request.invalid`, or 400, 408 or 431 without a body                 | only with 200 |
| P30 | 14   | Host with an ending /..                          | 200, path `["a"]`, or 400, `request.invalid`, or 400, 408 or 431 without a body              | only with 200 |
| P31 | 14   | X-Forwarded-Host and Forwarded count for nothing | 200, path `[]`                                                                               | 1             |

**What Node.js refuses by itself**

|     | Rule | What is sent                                                       | Expected                       | Edge called |
| --- | ---- | ------------------------------------------------------------------ | ------------------------------ | ----------- |
| N1  | 8    | Content-Length and Transfer-Encoding                               | 400, 408 or 431 without a body | 0           |
| N2  | 8    | two Content-Length that differ                                     | 400, 408 or 431 without a body | 0           |
| N3  | 8    | Content-Length: +7                                                 | 400, 408 or 431 without a body | 0           |
| N4  | 8    | a space before the colon                                           | 400, 408 or 431 without a body | 0           |
| N5  | 8    | no Host                                                            | 400, 408 or 431 without a body | 0           |
| N6  | 8    | no HTTP at all                                                     | 400, 408 or 431 without a body | 0           |
| N7  | 8    | more than 16 KB before the body                                    | 400, 408 or 431 without a body | 0           |
| N8  | 8    | a body hidden behind a wrong length: the second request is not run | 400, 408 or 431 without a body | 0           |

**The body**

|     | Rule  | What is sent                                                    | Expected                                                                 | Edge called  |
| --- | ----- | --------------------------------------------------------------- | ------------------------------------------------------------------------ | ------------ |
| B1  | 11    | text/plain                                                      | 400, `request.invalid`                                                   | at most once |
| B2  | 11    | no Content-Type                                                 | 400, `request.invalid`                                                   | at most once |
| B3  | 11    | a space within the type                                         | 400, `request.invalid`                                                   | at most once |
| B4  | 11    | a tab and a word after the type                                 | 400, `request.invalid`                                                   | at most once |
| B5  | 11    | a space and another type after it                               | 400, `request.invalid`                                                   | at most once |
| B6  | 11    | two types in one, with a comma                                  | 400, `request.invalid`                                                   | at most once |
| B7  | 11    | two types in one, the right one last                            | 400, `request.invalid`                                                   | at most once |
| B8  | 11    | the right type only as a parameter                              | 400, `request.invalid`                                                   | at most once |
| B9  | 11    | charset=latin1                                                  | 400, `request.invalid`                                                   | at most once |
| B10 | 11    | Content-Encoding: gzip                                          | 400, `request.invalid`                                                   | at most once |
| B11 | 11    | a key that stands twice                                         | 400, `request.invalid`                                                   | at most once |
| B12 | 11    | a key that stands twice, once written with \\u0061              | 400, `request.invalid`                                                   | at most once |
| B13 | 11    | 21 levels                                                       | 400, `request.invalid`                                                   | at most once |
| B14 | 11    | 100,000 levels                                                  | 400, `request.invalid`                                                   | at most once |
| B15 | 11    | bytes that are no UTF-8                                         | 400, `request.invalid`                                                   | at most once |
| B16 | 11    | nothing                                                         | 400, `request.invalid`                                                   | at most once |
| B17 | 11    | text behind the end                                             | 400, `request.invalid`                                                   | at most once |
| B18 | 11    | **proto**: a name like any other, and nothing else changes      | 200, the name is there, and no object changed, or 400, `request.invalid` | at most once |
| B19 | 10    | Content-Length above the limit: refused before anything is read | 413, `request.too_large`, closes                                         | at most once |
| B20 | 10    | chunks above the limit                                          | 413, `request.too_large`, closes                                         | at most once |
| B21 | 8, 10 | a wrong length of a chunk                                       | 400, 408 or 431 without a body, or 400, `request.invalid`                | at most once |
| B22 | 10    | a body without an end: 10 seconds                               | 408, `request.too_slow`, closes, after 9.5 to 11 s                       | at most once |

**The checks before the edge**

|     | Rule   | What is sent                                                 | Expected                                                                           | Edge called   |
| --- | ------ | ------------------------------------------------------------ | ---------------------------------------------------------------------------------- | ------------- |
| C1  | 12     | nobody                                                       | 401, `auth.required`                                                               | 0             |
| C2  | 12     | a wrong token                                                | 401, `auth.required`                                                               | 0             |
| C3  | 12     | nobody, at an address below the edge                         | 401, `auth.required`                                                               | 0             |
| C4  | 12     | nobody, with a method that is seldom used (PURGE)            | 401, `auth.required`                                                               | 0             |
| C5  | 12     | nobody, HEAD                                                 | 401, no body                                                                       | 0             |
| C6  | 12     | nobody, OPTIONS without the question of a browser            | 401, `auth.required`                                                               | 0             |
| C7  | 12     | nobody, at an address that is not there                      | 404, `request.unknown_address`                                                     | 0             |
| C8  | 10, 12 | nobody, with a body announced: not told to go on, and closed | 401, `auth.required`, no 100 before, closes                                        | 0             |
| C9  | 18, 19 | a cookie, without a sign where it comes from                 | 403, `auth.cross_site`                                                             | 0             |
| C10 | 19     | a cookie, from another website                               | 403, `auth.cross_site`                                                             | 0             |
| C11 | 19     | a cookie, same-site                                          | 403, `auth.cross_site`                                                             | 0             |
| C12 | 19     | a cookie, same-origin                                        | 200, JSON `{"a":1}`                                                                | 1             |
| C13 | 20     | a cookie and a token                                         | 401, `auth.required`                                                               | 0             |
| C14 | 18     | a cookie, with X-HTTP-Method-Override: GET                   | 403, `auth.cross_site`                                                             | 0             |
| C15 | 21     | a browser asks for a website that is allowed                 | 204, `access-control-allow-origin`, `vary`                                         | 0             |
| C16 | 21     | a browser asks for another website                           | 204, no `access-control-allow-origin`                                              | 0             |
| C17 | 6      | an address of the framework that is not there                | 404, `request.unknown_address`                                                     | 0             |
| C18 | 12     | nobody, who asks for a WebSocket                             | 401, `auth.required`                                                               | 0             |
| C19 | 8, 12  | nobody, with HTTP/1.0 and without Host                       | 401, `auth.required`, or 400, `request.invalid`, or 400, 408 or 431 without a body | only with 200 |

**An edge with a fault**

|     | Rule   | What is sent                                                   | Expected                 | Edge called |
| --- | ------ | -------------------------------------------------------------- | ------------------------ | ----------- |
| E1  | 29     | the edge gives Content-Length                                  | 500, `system.unexpected` | 1           |
| E2  | 29     | the edge gives Transfer-Encoding                               | 500, `system.unexpected` | 1           |
| E3  | 29     | the edge gives Connection                                      | 500, `system.unexpected` | 1           |
| E4  | 29     | the edge gives Access-Control-Allow-Origin                     | 500, `system.unexpected` | 1           |
| E5  | 29     | the edge gives Set-Cookie of the sign-in                       | 500, `system.unexpected` | 1           |
| E6  | 29     | the edge gives a header with a line break                      | 500, `system.unexpected` | 1           |
| E7  | 29     | the edge gives a name of a header with a space                 | 500, `system.unexpected` | 1           |
| E8  | 29     | the edge gives the status 99                                   | 500, `system.unexpected` | 1           |
| E9  | 29     | the edge gives the status 700                                  | 500, `system.unexpected` | 1           |
| E10 | 29     | the edge gives nothing at all                                  | 500, `system.unexpected` | 1           |
| E11 | 30     | the edge throws                                                | 500, `system.unexpected` | 1           |
| E12 | 29     | 204 with a body: no body, and the next answer is right         | 204, no body             | 1           |
| E13 | 29     | a letter of two bytes: the length is that of the bytes         | 200, the text "Grüße"    | 1           |
| E14 | 29, 30 | the edge throws after the first piece: cut off, without an end | 200, then cut off        | 1           |

For C, each address of this table is also sent without a sign-in, to two servers of each framework: one with the check as its hook (Fastify) or middleware (Hono), and one with the check as a function before everything. The edge has to be called 0 times.

### B. Time and stopping

The limits are those of the RFC, not shortened. "In time" is at most 1 second after the limit.

| #   | Rule       | What happens                                                                          | Expected                                                                                                                                                                                                                               |
| --- | ---------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T1  | 9          | One line before the body, then a letter each second                                   | 408 and closed, after 10 to 12 s. It is looked for each second, so the limit is 11 s                                                                                                                                                   |
| T2  | 10         | A body with one byte each second                                                      | 408 `request.too_slow` and closed, after 10 to 11 s                                                                                                                                                                                    |
| T3  | 9          | 500 connections with half a request, and good ones beside them                        | Each good one is answered within 1 s. All 500 are closed after 12 s                                                                                                                                                                    |
| T4  | 12         | The other side goes away while the check runs, 200 times                              | The edge is never called without an asker                                                                                                                                                                                              |
| T5  | 28         | The other side goes away in the middle of an answer in pieces, 200 times              | `signal` is aborted and the pieces end, within 1 s                                                                                                                                                                                     |
| T6  | 31, 38     | The edge never answers                                                                | 503 `system.busy` after 30 to 31 s, and `signal` is aborted                                                                                                                                                                            |
| T7  | 31, 38     | The other side does not read an answer without an end                                 | Cut off after 30 to 31 s. Meanwhile less than 20 MB more memory                                                                                                                                                                        |
| T8  | 4          | A connection after its first answer, without another request                          | Closed after 75 to 76 s                                                                                                                                                                                                                |
| T9  | 10         | Nobody signed in, who sends a body of 1 GB                                            | 401. Closed at most 3 s after the answer, and less than 20 MB were read                                                                                                                                                                |
| T10 | 3          | A request before the app is running                                                   | 503 `system.busy`, and `/.ready` gives 503                                                                                                                                                                                             |
| T11 | 37, 38, 41 | A stop with 50 requests in work: 25 need 10 s, 25 never end. Ten connections are idle | At once: `/.ready` says no, and each answer has `Connection: close`. After 5 to 6 s: no new connection, and the idle ones are closed. The first 25 are answered. After 30 to 31 s the others get 503, and the entry in the log says 25 |
| T12 | 40         | A second stop, 1 s after the first                                                    | All is over within 1 s                                                                                                                                                                                                                 |
| T13 | 39         | A stop after an error that nobody caught                                              | No new connection at once. What runs is broken off after 3 to 4 s                                                                                                                                                                      |
| T14 | mark       | After T1 to T9, the garbage is collected                                              | The memory in use is at most 10%, or 5 MB if that is more, above that before T1, measured after 1,000 good requests                                                                                                                    |

During all of it, the process may not end, and neither `uncaughtException` nor `unhandledRejection` may come.

### D. Speed

64 connections that stay open, four rounds of 15 seconds for each candidate "by our rules", in turning order. Each server has 2 CPUs, the program that asks has others.

1. `/api/ping`, with an answer of 1 KB
2. JSON of 10 KB in and out
3. The same, with one question to PostgreSQL 16. This one has the mark

Counted: requests for each second, the slowest 1 in 100, and memory. Each number is the middle of the four rounds, and the lowest and highest stand beside it. If the most and the least requests for each second of one candidate lie further apart than 10% of its middle, the mark cannot be read, and the result is "not tested". The slowest 1 in 100 is compared by its middle alone, and its spread is only shown.

### E. Code that we carry

A script counts the lines "by our rules", without tests, empty lines and comments. A line that only switches off or goes around something of the framework is marked as such in the code when it is written. Counted apart: rules that cannot be met.

### F. Upkeep

For the 12 months before today: packages that come along, releases, and published security notices, also those of `node:http`. Each notice is read, with the answer to one question: would it have hit our use, as built here "by our rules"? And how many days lay between the notice and the version that repairs it.

---

## Results

Everything above was fixed before the first run. The words "by our rules" mean a candidate that is built with public options alone, so that RFC 36 holds.

### What was run

- Node.js 26.15.1, Fastify 5.12.10, Hono 5.0.3 with `@hono/node-server` 2.1.13, PostgreSQL 16, on Linux. Each server ran in a container of its own, with 2 CPUs.
- **A fourth server was added after the marks were fixed:** the one that stands on `main` (8f736f53), through its own `openServer`. "Node.js alone" below is the trial server that has all rules. `main` does not have all of them yet.
- All candidates share the readers of `main` for address, headers, website and JSON, and the same edge.
- An earlier run on the same day used an older reader for JSON, the same for all. Its answers were the same as here, and its results are not used.
- **The JSON of the speed test had 7,947 bytes, not the 10 KB of the plan,** also in the requests with a question to PostgreSQL. It was the same for all four, so the comparison holds.

**The test was tested first.** All four servers with a fault were found.

| Fault                     | Found by                                                                   |
| ------------------------- | -------------------------------------------------------------------------- |
| Rule 7 left out           | 33 requests, with each header that stands twice, `..` and `%2e` among them |
| The checks after the edge | 37 requests, and 900 of the 1,260 of C reached the edge                    |
| No limit for the body     | B19, B20 and B22                                                           |
| No limit of 30 seconds    | T6                                                                         |

### A and C: the right answers

|                                                          | `main`     | Node.js alone | Fastify       | Hono          |
| -------------------------------------------------------- | ---------- | ------------- | ------------- | ------------- |
| A, by our rules                                          | 121 of 121 | 121 of 121    | 121 of 121    | 121 of 121    |
| C, 1,260 requests without a sign-in: the edge was called | 0          | 0             | 0             | 0             |
| The same two, with the check before everything           | not needed | not needed    | 121 of 121, 0 | 121 of 121, 0 |
| A, the framework as it comes                             | –          | –             | 1 of 121      | 13 of 121     |

**The last line is no mark.** Most of those misses are our own headers and codes, which no framework can know. Without them, Fastify still differs in 99 requests and Hono in 73. Examples: both let a request with `Host` or `Content-Type` twice reach the edge. Fastify accepts `Authorization` twice too. Both take a body of `text/plain`, and both take a key that stands twice in JSON. The framework does not take these rules over from us: each of the three needs our own readers.

### B: time and stopping

|                                      | `main`                                            | Node.js alone | Fastify | Hono   |
| ------------------------------------ | ------------------------------------------------- | ------------- | ------- | ------ |
| T1 to T5, T9, T10, T12 to T14        | met                                               | met           | met     | met    |
| T6, an edge that never answers       | 30.0 s                                            | 30.0 s        | 30.0 s  | 30.0 s |
| T7, somebody who does not read       | **missed: stays open**                            | 30.3 s        | 30.2 s  | 30.0 s |
| T8, an idle connection, 75 to 76 s   | **missed: 76.001 s**                              | 75.0 s        | 75.0 s  | 75.0 s |
| T11, a stop with 50 requests in work | met, with one entry in the log for each of the 25 | met           | met     | met    |

No process ended, and there was no error that nobody caught. Memory was back within 0.7 MB for all four.

- **`main` was run twice.** The first time, on 7dd9b8d6, it also missed T6 and T11 to T13: the limit for an answer and the orderly stop were not built then. They came in the same day (#895), and the table shows the state with them.
- **T7:** `main` breaks off a request only as long as nothing of its answer was sent. An answer that has begun has no limit there. Whether rule 31 wants one is a question for the RFC: it says "if there is no answer after 30 seconds". The mark was fixed with a limit, and "Node.js alone" shows that it can be done.
- **T8:** Node.js adds one second of its own to the limit (`keepAliveTimeoutBuffer`). `main` leaves it as it is. With 0, the connection closes after 75.0 s.
- T6 of "Node.js alone" was missed in the very first try of the test itself. A connection of an earlier test ended during T6. T6 now begins after that one is over, for all candidates.

### D: speed

| One question to PostgreSQL: the mark       | `main`                 | Node.js alone          | Fastify                | Hono                   |
| ------------------------------------------ | ---------------------- | ---------------------- | ---------------------- | ---------------------- |
| Requests for each second                   | 1,395 (1,369 to 1,440) | 1,467 (1,412 to 1,486) | 1,364 (1,334 to 1,401) | 1,358 (1,323 to 1,392) |
| Of the fastest, at least 90%               | 95.1%                  | the fastest            | 93.0%                  | 92.6%                  |
| The slowest 1 in 100                       | 65.3 ms (65.0 to 66.3) | 67.4 ms (63.6 to 70.5) | 74.4 ms (68.6 to 79.9) | 76.3 ms (71.0 to 77.6) |
| Slower than the fastest, at most 10%       | 3.0% quicker           | the fastest            | **missed: 10.4%**      | **missed: 13.2%**      |
| Furthest apart, of the middle, at most 10% | 5.1%                   | 5.0%                   | 4.9%                   | 5.1%                   |
| Memory                                     | 145 MB                 | 140 MB                 | 144 MB                 | 139 MB                 |

"The fastest" is the one with the most requests. Compared with the lowest time of the four, that of `main`, the result is the same: Fastify and Hono miss, Node.js alone does not.

**Fastify missed by 0.3 ms, and its rounds lie 11 ms apart.** The mark compares the middle alone, so it is a miss, but one within the noise of a single run: another run could end on the other side.

Only reported, in requests for each second and the slowest 1 in 100:

|                 | `main`         | Node.js alone  | Fastify         | Hono            |
| --------------- | -------------- | -------------- | --------------- | --------------- |
| 1 KB            | 12,354, 6.8 ms | 15,058, 7.0 ms | 12,681, 10.3 ms | 11,442, 11.1 ms |
| JSON in and out | 2,016, 42.4 ms | 2,120, 42.6 ms | 1,973, 50.6 ms  | 1,988, 47.5 ms  |

Memory in the same runs:

|                 | `main` | Node.js alone | Fastify | Hono   |
| --------------- | ------ | ------------- | ------- | ------ |
| 1 KB            | 129 MB | 183 MB        | 207 MB  | 198 MB |
| JSON in and out | 137 MB | 132 MB        | 151 MB  | 149 MB |

- All 48 rounds had only right answers and no error. The asking program used at most 37% of a CPU, so it held nobody back.
- This was the only full run. Four starts before it ended before the first round, because other work ran on the computer or a server did not start. The limit for "other work" was raised from 12% to 20% of the computer after them, before there was any result. A trial of one second for each server, to see whether the test works, is not counted.
- One other program used one of 32 cores the whole time, the same for all four.

### E: the code that we carry

|               | Lines of its own | Of these, lines that switch off or go around the framework |
| ------------- | ---------------- | ---------------------------------------------------------- |
| Node.js alone | 31               | 0                                                          |
| Fastify       | 75               | 12                                                         |
| Hono          | 67               | 7                                                          |

About 165 lines more are the same for all three: reading the body, writing the answer, answering what Node.js cannot read, and stopping. No rule of RFC 36 is left that one of the three cannot meet.

### F: upkeep, from 2025-12-23 to 2026-12-23

|                            | Node.js     | Fastify | Hono | `@hono/node-server` |
| -------------------------- | ----------- | ------- | ---- | ------------------- |
| Packages that come along   | 0           | 46      | 0    | 0                   |
| Releases                   | –           | 28      | 78   | 38                  |
| Security notices           | 78          | 19      | 65   | 19                  |
| Of these, high             | 23          | 9       | 6    | 1                   |
| Days from notice to repair | not counted | 0       | 0    | 0                   |

- "0 days" means that a repaired version was there before the notice, or within about an hour of it.
- **All three stand on Node.js, so its notices count for each of them.** Nearly all are about HTTP/2, TLS, the permission model or `crypto`. None was found that hits our use of plain HTTP/1.1: the one for `headersDistinct` needs a property that we do not read, and the one that leaks memory names cleartext `node:http` as not affected.
- Two packages under Fastify had notices of their own: `fast-uri` 17, 11 of them high, and `find-my-way` 1. Our build does not use the parts that they are about.
- **The notices of the frameworks were read as summaries, and those that could touch our use in full.** By our rules, most parts that they are about are switched off: the readers of bodies, the schemas, the cookies, the pages.

**Two of them were tried,** with the versions from before the repair (Fastify 5.12.1; Hono 4.13.15 with its server 2.1.5). All 121 requests, C, and T4 ran again.

|                | Check as hook or middleware                                                                                                                            | Check before everything |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------- |
| Fastify 5.12.1 | Our handler ran 4 times for a request that no hook had seen. It failed there, because the result of the check was missing. The edge was called 0 times | nothing                 |
| Hono 4.13.15   | P16 got no answer                                                                                                                                      | nothing                 |

They fit GHSA-p68q-wchp-6fh7 and GHSA-h7mg-cq63-vhpq. The cause was not traced in their code. **So a check that hangs in the framework depends on its router. One that stands before it does not.**

### What was not tested

- HTTP/2, TLS and other operating systems: RFC 36 does not use them.
- Databases other than PostgreSQL, for D.
- The marks ask that a second person looks for an option before a miss counts as one that nothing repairs. No candidate by our rules had such a miss, so nobody had to.

### What this means

**By the marks:** Node.js alone met all of them. Fastify and Hono met A, B and C, and missed the slowest 1 in 100 of D. `main` met A, C and D, and missed T7 and T8 of B. No candidate is out by A or C.

**All three can hold RFC 36, and none takes its rules over from us.** The readers for the address, the headers and JSON are ours in each case. What a framework would bring is its router and its plugins. For that, there are 36 to 44 lines more of our own, and notices of its own to follow.

**Options:**

1. **Stay with Node.js alone,** as `main` does. `main` then needs two repairs: `keepAliveTimeoutBuffer` set to 0 (T8), and a limit for an answer that has begun (T7), if RFC 36 rule 31 is meant so.
2. **Take Fastify or Hono,** if their plugins are worth it one day. The checks then stand before the framework and not in its hooks. The miss in D is small, and a question to the database takes most of the time.

**For RFC 36:** rule 31 does not say whether 30 seconds also hold for an answer that has begun. Without a limit, somebody who does not read keeps a connection for as long as they like.

### How to repeat it

Build one server for each candidate, with the edge described above, and give all of them the readers of `packages/core/http`. Send the requests of the table as bytes over a plain connection, not with an HTTP client: a client repairs many of them. Run B with the limits as they stand. For D, give PostgreSQL, each server and the asking program CPUs of their own. The code of the trial is not kept.

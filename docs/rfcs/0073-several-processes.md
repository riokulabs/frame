# RFC 73: Several processes on one computer

Status: accepted

Stories: S-055.1, S-056.1

Decisions used: FND-02 (Agreed)

Decisions added or changed: None

## Summary

One process uses one processor. With one setting, `start` runs several of them behind one port and replaces those that end or hang. For the framework, each of them is a server, as [RFC 65](./0065-several-servers.md) has it, so nothing in an app changes.

## Example

```sh
APP__CORE__PROCESSES=4 npx fw-dev start
```

```json
{
  "time": "2026-12-27T14:02:11.482Z",
  "level": "info",
  "event": "processes.running",
  "release": "1.0.0",
  "values": { "count": 4 }
}
```

In NestJS, one writes the part with `node:cluster` by hand, or installs PM2. Then each process has limits, timers and connections of its own, and nobody divides anything.

## Rules

### The first process and the others

1. `core.processes` is a whole number from 1 to 64, and 1 by default. It counts only for `start` in production. In development, in tests and in an app inside another program there is one.
2. With 1, everything is as without this page. With more, the process that was started runs no code of the app or of a plugin. It starts the others, and is called the first process here.
3. The others are made with `node:cluster`, and connections go to them in turns (`SCHED_RR`).
4. At first there is one. The others start when it runs, which it tells the first process, so a mistake in the app is said once. If it ends before it ever ran, all of it ends, with its exit code, and with 1 if a signal ended it.
5. Each has a row of its own in `sys_process`. If there are several, `name` ends with a slash and a number from 1 on, such as `web-1/2`. A long name is cut before the slash, never after it. One that takes the place of another gets its number.

   If one start runs several, the entry `processes.running` of the first process says once that all of them run, and only number 1 says the warnings of the start.

### What a setting counts for

6. **`databaseConnections`, `jobPlaces` and `requestsAtOnce` count for the whole start,** and are divided evenly. What is left over goes to the first ones, one each. This holds in the same way with one process.
7. One of them that is not set has its usual value in each process. So 4 processes without a setting open 40 connections, and one more each, as today.
8. With more than one, if a process would get fewer than 3 connections, or fewer than 10 requests, the start ends with `settings.invalid_value`, which names the smallest number that is enough.
9. The heap of each process gets an even part of the memory that the container or the computer has, after 64 MB are taken off for the first process and 224 MB for each other one. These are for what stands outside of the heap: Node.js itself, and three passwords at once ([RFC 52](./0052-counting-tries.md) rule 18). If Node.js would give it less, it gets that. If the options of Node.js name `--max-old-space-size`, that counts for each process, and rule 10 does not apply: whoever names it has calculated already.
10. If this part is below 128 MB, the start ends with `processes.too_little_memory`. So 4 processes need about 1.5 GB.

### When one ends or hangs

11. A process that ends without having been asked to is replaced, at once if it had run. If it ends before it runs, the next try for its number comes after 1, 2, 4, 8 and 16 seconds, and then every 30, until one runs. Each number counts for itself. One that cannot be made, because the computer has no memory or no room for it, counts as one that ended before it ran. Its entry has a `reason`, such as `EAGAIN`. Only the very first one ends the start.
12. Each process tells the first one its state: `starting`, `waiting` for its database, or `running`. It does so at each change and every 5 seconds. If nothing comes for 30 seconds, it is ended with SIGKILL, because code that never ends hears no other signal. Then rule 11 holds. If the first process itself stood still for more than 5 seconds, it begins to count anew.
13. If no process has run or waited for its database at any moment of the last 60 seconds, all of it ends with exit code 1. Those that are left are stopped as by SIGTERM. A process runs from the moment at which it answers requests until it ends. One that runs and ends again and again is replaced for ever, and each time the log says so: giving up would take the app away from everybody.
14. If the first process dies, the others stop as after SIGTERM. For that, each sets `exitedAfterDisconnect` at its start. Otherwise Node.js would end it in the middle of its answers.

Also, with the next free number:

23. If a process ends while a connection is being handed to it, the first process closes this connection at once. It is not given to another one, because the request could have begun already. Its sender hears that the connection is gone, and can ask again with the same repeat key.

### Stopping

15. SIGTERM and SIGINT count for the first process alone. It passes each one on to all others as a message. One that still loads its code would not hear it, and Node.js would drop it without a word. So each says `starting` as soon as it listens, and gets then what came before. If the signal reaches them as well, as with Ctrl+C or from systemd, they ignore it. Otherwise it would count twice, and the second one ends a stop at once ([RFC 11](./0011-starting-and-stopping.md) rule 19).
16. After the first signal, nobody is replaced.
17. A process that has not ended 45 seconds after the signal is ended with SIGKILL.
18. The exit code is 0 if all processes that were there at the first signal ended with 0, and otherwise 1. One that was replaced before does not count.

### The log

19. The others write to pipes, and the first process passes on whole lines. If several write to one output, a line can be cut by another one. What is longer than 1,000,000 bytes without an end is passed on as it is, so the first process never keeps more than that for each.
20. If several processes run, each entry has `process`, the number of rule 5.
21. If the output takes nothing, the first process stops reading the pipes. So [RFC 30](./0030-what-a-running-app-shows.md) rules 20 and 21 hold in each of the others.
22. The first process writes these entries itself. In them, `process` is the one that they are about:

    | Event               | Level   | When                               | `values`                                                      |
    | ------------------- | ------- | ---------------------------------- | ------------------------------------------------------------- |
    | `process.ended`     | `error` | Rule 11                            | `code`, `signal` or `reason`, and `againIn`: how many seconds |
    | `process.silent`    | `error` | Rule 12, before it is ended        | `seconds`                                                     |
    | `processes.running` | `info`  | All of them run for the first time | `count`                                                       |

## Tables and types

No table changes. `core` gets `processes`. `sys_process.name` can be longer by the number.

```text
packages/core/runtime/src/processes/   first-process.ts  other-process.ts  shares.ts  lines.ts
```

Between them go only `{ state: "starting" | "waiting" | "running" }` and `{ stop: "SIGTERM" | "SIGINT" }`.

## Errors

| Code                          | When    | What to do                                                      |
| ----------------------------- | ------- | --------------------------------------------------------------- |
| `settings.invalid_value`      | 1 and 8 | Give the number that is named, or fewer processes               |
| `processes.too_little_memory` | Rule 10 | Fewer processes, or more memory. It says how many processes fit |

## Security and tenancy

- **Who is allowed what** is read from the database for each request, in each process. None of them trusts another.
- **What a process keeps in memory** counts for itself, as on several servers: which sign-ins it knows (RFC 64 rule 3), and the counts of RFC 60, which are compared once a second.
- **An endless loop in one route** takes one process for 30 seconds, and no longer the whole server. Whoever can cause it again and again can still take all of them, and `process.silent` does not say which route it was.
- **If the first process dies in a container,** it is usually process 1 there. Then the system ends all others at once, and rule 14 cannot help. With `--init`, or under systemd, it does.
- **Code that writes with `writeSync`** stands still if nobody takes the output, and is ended after 30 seconds. The log and `console.log` go on.
- **A killed process** loses its open requests and leaves its jobs to the others after 60 seconds, as a server that died.

## What it costs

- About 40 MB for the first process, and for each other one what an app needs by itself.
- With several companies, each process also opens up to 6 connections to the list of them, as each server does today.
- Whoever sets a number of connections and later more processes has the same number of connections as before, and fewer for each process. That is the purpose: the database counts all of them.
- Browsers and proxies keep a connection open, and all its requests go to one process. With few connections, some have more to do than others.

## What we did not choose, and why

| Alternative                                                           | Why not                                                                                                                                                                                                 |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Each process opens the port itself (`reusePort`)                      | At a planned stop, 5 of 6,367 requests were lost, and none with `cluster`. With 8 connections, one of four processes got none. And it is not there on every system                                      |
| Closing a connection that a process has not taken within some seconds | The first process cannot tell one that died from one that computes for 6 seconds, and would cut people who get their answer                                                                             |
| Handing over the connections ourselves (`net` with `pauseOnConnect`)  | Only public parts of Node.js, but the server would take connections that it did not listen for, and all limits of HTTP would have to be looked at again. It is the way if rule 23 stops working one day |
| Threads in one process                                                | An endless loop could be ended, but a crash of Node.js takes all of them. Plugins and drivers are rarely tested in threads                                                                              |
| Settings that count for each process                                  | Whoever raises `processes` from 1 to 8 would open 88 connections, and a database often allows 100                                                                                                       |
| As many processes as processors, by themselves                        | Each costs memory and connections, and in the end the database is the limit. It can come as a word later                                                                                                |
| A start that replaces one after the other, for a new release          | Containers and servers are replaced as a whole. [S-055](../specs/S-055-replace-a-server-while-people-work.md) covers that                                                                               |

## Changes in other pages

- [RFC 43](./0043-jobs.md) rule 22 and [RFC 64](./0064-fair-turns.md) rule 18: the number is that of the whole start (rule 6).
- [RFC 11](./0011-starting-and-stopping.md) rule 32: with several processes, rule 15 here.
- [RFC 30](./0030-what-a-running-app-shows.md) rule 7: an entry can have `process`.

## Order of building

| Slice | What                                              | After |
| ----- | ------------------------------------------------- | ----- |
| 1     | Rules 1 to 10 and 14 to 21, without replacing     |       |
| 2     | Rules 11 to 13 and 22                             | 1     |
| 3     | How much 1, 2, 4 and 8 processes answer, measured | 1     |

## How to test it

In a container with 2 processors, on one database, because nothing here asks it anything new:

1. A stop while 32 callers ask without a pause: no answer is missing. Then the same with the first process killed, where another program is process 1.
2. 4 processes write lines of 9,000 bytes: none is cut.
3. A route with an endless loop: the others go on answering, and after 30 seconds there are as many processes as before.
4. An app that ran, and from then on ends before it runs: after 60 seconds, all of it ends with 1.
5. With the smallest memory that rule 10 allows, under load and with twelve wrong passwords at once: no process is ended by the system.

**Tried** with Node.js 26 in a container: how connections are shared (18, 16, 15 and 15 of 64), a planned stop (none of 6,367 lost), one process killed (10 of 3,724 lost), the first process killed in the middle of 6 slow requests (all lost without rule 14, and none with it), lines of 4,000 bytes to one output (22 of 1,200 cut), an endless loop (SIGTERM does nothing), and the heap in 512 MB (268 MB for each process, so four of them would need twice what is there). **Not tried:** all of it with a real app.

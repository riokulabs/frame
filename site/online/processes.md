# Use every processor

One process of Node.js uses one processor. On a server with several, let one `start` run several processes:

```sh
APP__CORE__PROCESSES=4 npx fw-dev start
```

When all of them run, the log says so once:

```json
{
  "time": "2026-12-27T14:02:11.482Z",
  "level": "info",
  "event": "processes.running",
  "release": "1.0.0",
  "values": { "count": 4 }
}
```

They answer at the same port, and nothing in your code changes. In development there is always one.

## How many

- **As many as there are processors for the app,** and no more. The database needs some too if it runs on the same server.
- **Each needs about 350 MB of memory:** 2 processes about 800 MB, and 4 about 1.5 GB. With less, the app does not start, and says how many fit.
- **Each opens connections to the database.** Without a setting that is 10 for each, and one more. The database has to allow them all. If it does not, some requests get 503 under load, and the next ones are answered again.

## What more processes bring

Answers in a second, on PostgreSQL 16 and MariaDB 11.8:

| Processes | A route without records | A list of 20 records | A change      | A booking     |
| --------- | ----------------------- | -------------------- | ------------- | ------------- |
| 1         | 6,442 / 6,420           | 610 / 455            | 357 / 278     | 338 / 258     |
| 2         | 12,665 / 12,755         | 1,213 / 853          | 673 / 514     | 630 / 492     |
| 4         | 22,806 / 23,305         | 1,827 / 1,397        | 1,032 / 825   | 975 / 782     |
| 8         | 32,622 / 33,270         | 2,418 / 2,057        | 1,452 / 1,225 | 1,385 / 1,175 |

- **Two processes answer almost twice as much as one,** four about three times as much, and eight four to five times.
- **With eight, the limit is mainly the app.** Its processes are nearly as busy as one alone, and each answer costs them up to twice the time of a processor. A part of that is the computer: the processes share its memory and caches, and a program that makes many objects gets slower by that, also without the framework. How much of the rest is the app is not known yet. For lists and changes, the database was busy too: about 4 processors were at work on its 4 cores.
- **These numbers are for comparing, not for planning.** 128 people sent the next request as soon as they had an answer, so everybody waited: with one process, 0.2 to 0.5 seconds for a list or a change.

It was measured on 2026-12-27, on a computer with 16 cores (AMD Threadripper 1950X). The app had 8 of them, and the database and the callers 4 each. In every row, all processes together had 40 connections to the database. Each number is the middle of three rounds of 8 seconds. Repeat it on a computer on which nothing else runs, in a clone of the framework:

```sh
node tests/trials/run.ts processes
```

It needs Podman, 4 cores at least and 16 for all rows, and about 30 minutes.

## What the processes share

These settings count for the whole start, and each process gets an even part:

| Setting               | If you set it to 40, with 4 processes | If you do not set it |
| --------------------- | ------------------------------------- | -------------------- |
| `databaseConnections` | 10 each                               | 10 each              |
| `jobPlaces`           | 10 each                               | 5 each               |
| `requestsAtOnce`      | 10 each                               | 1000 each            |

Each process needs 3 connections and 10 requests at least. With fewer, the app does not start, and names the smallest number.

**What your code keeps in a variable, only its own process has.** The next request can come to another one, as with several servers. So keep in the database what all have to know.

## Stop it

Send `SIGTERM` to the process that you started. It tells the others, and ends when all of them have answered what they had begun. The times are [the same](./health.md#stop-and-replace-it).

**In a container, use `docker run --init`,** or `init: true` in Compose. Without it, the process that you started is the first one of the container. If that one dies, the system ends all others in the middle of their answers.

## In the log

Each line has `process`, with a number from 1 on. The lines of all processes come out at one place, and none is cut by another.

## When one ends or hangs

- **A process that ends is replaced at once,** and the others go on answering. What it was doing is lost, as with a server that dies, and its [jobs](../core/jobs.md) begin again after a minute. Whoever waits for it hears at once that the connection is gone, and can ask again with the same [`Idempotency-Key`](../programs/rest.md#the-same-request-twice).
- **One that hangs is ended after 30 seconds,** and then replaced. That happens to code that never ends, such as an endless loop.
- **One that ends before it runs** is tried again after 1, 2, 4, 8 and 16 seconds, and then every 30.
- **If none has run for a minute,** the app ends with exit code 1, so Docker or systemd see it. It goes on while they wait for the database.

The log says each time which one it was: `process.ended` and `process.silent`. If one of them comes again and again, look at the lines before it with the same `process`.

## Coming from NestJS

| There                                                 | Here                                      |
| ----------------------------------------------------- | ----------------------------------------- |
| `node:cluster` in `main.ts`, or `pm2 start -i 4`      | `APP__CORE__PROCESSES=4`                  |
| A pool of connections in each process                 | One number for all, which is divided      |
| A timer runs in each process, unless you prevent that | A [job](../core/jobs.md) runs in one only |

## Related

- [Settings](../reference/settings.md) · [Is it running?](./health.md) · [Logs](./logs.md)

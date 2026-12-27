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
- **Each opens connections to the database.** Without a setting that is 10 for each, and one more. The database has to allow them all.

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

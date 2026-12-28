# What happens when a server dies

A server can end without a warning, such as when something kills its process. This page says what your app keeps then, what the program that asks it has to do, and how to see it for yourself.

## What you can rely on

- **A confirmed change is there.** Whoever heard "yes" finds the change in the database, once, with its entry in the history.
- **A change is whole or not there at all.** What was not confirmed can be either, and never half.
- **A job goes on at another server.** A server says every 15 seconds that it still has its jobs. If it says nothing for a minute, another one takes them. But if its server dies three times in a row, the job has failed with `job.worker_lost`, and nobody tries it again by itself: `npx fw-dev jobs` shows it, and `npx fw-dev jobs retry` with its ID starts it once more.
- **A job that writes has its effect once.** Its changes and its end are saved together.
- **A job that calls somebody else can call them twice.** The server can die between the call and the end of the job. `job.id` is the same each time, so send it along, and let the other side leave out what it has already.

## What the program that asks has to do

If it hears nothing, it does not know whether its change was saved. So it sends the same request again, with the same key:

```sh
curl "$APP/api/v1/projects" \
  --header "Authorization: Bearer $TOKEN" \
  --header "Idempotency-Key: 4c1f0a52-project-harbor" \
  --json '{ "name": "Harbor", "customer": "0198c5a0-7c1e-7a35-9d55-3f0c2b6a1e20" }'
```

- **The first one was saved:** the answer is the first answer once more, and no second project is made.
- **It was not saved:** it is saved now.
- **A key counts for 24 hours.** So send it again within a day. Whoever comes later, such as on Monday for a payment of Friday, has to look first whether it is there: with the old key it would be done a second time.
- **`request.in_progress` or `system.outcome_unknown`:** nobody can say it yet. Wait for a second, and send the same again.

A new record can also have an ID that the program has chosen itself, as `id` in the body. Then it needs no key: sent again within 30 days it gets the same answer, and later `data.conflict`, so it is never there twice. A webhook such as that of Stripe has the ID of its message, and `once` in the route does the same.

In front of the servers stands a program that shares the requests between them. It has to ask `/.ready` every few seconds, and must not send a change again by itself: only whoever has the key can do that safely.

**Let it give up after one second if it cannot open a connection to a server.** Where a computer or a container is gone, nobody says no. So without such a limit, everybody whose request still goes there waits until their browser gives up. The limit is for opening the connection alone: an answer can take up to 30 seconds. The trial below does the same, and counts everybody who has to wait for longer than 5 seconds.

## See it for yourself

This starts three servers of the example app [invoicing](../../examples/invoicing/README.md), lets people use them, and kills one every two minutes. It needs a clone of this repository, Podman, 6 processors and 4 GB of memory:

```sh
node --run build
node tests/trials/run.ts killed-servers --database=postgres --minutes=10
```

Without the two options it takes an hour for PostgreSQL and one for MariaDB. Three lists are written meanwhile, and none of them knows the others: what was sent and answered, which letters arrived, and what stands in the database at the end. Then they are compared, and you see a table with a row for each promise above.

| It says     | It means                                                                                                       |
| ----------- | -------------------------------------------------------------------------------------------------------------- |
| `passed`    | Nothing was lost or done twice, and the kills met enough changes, letters and jobs in the middle of their work |
| `not shown` | Nothing was wrong, but too little was hit to prove anything. That is usual for less than an hour               |
| `failed`    | Something was lost, done twice or wrong. A copy of the database stays too                                      |

The lists and the logs of the servers always stay in the folder that it names, also when it passed, so that somebody else can count them. An hour makes about 120 MB.

`--seed` with the number of an earlier trial kills the same servers at the same times. `--prove` plants four faults, one after the other, such as a server that says "yes" before it has saved, and shows that each is found.

**What it does not show:** a computer that loses power, where nobody tells the database that the server is gone, a payment that was saved and whose answer was lost, a database that dies, a network that is slow or cut, several companies, and servers that are replaced in an orderly way.

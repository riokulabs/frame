# Is it running?

Everybody can ask whether the app takes requests:

```sh
curl http://127.0.0.1:3000/.ready
```

It is `ready` with the status 200, or `not ready` with 503. Nothing else is said, so it can be open to all. Give this address to whatever sends requests to the app: a load balancer, Docker or Kubernetes.

| The app …                        | `/.ready`                  |
| -------------------------------- | -------------------------- |
| Starts, or waits for a migration | 503                        |
| Runs                             | 200                        |
| Was told to stop                 | 503, from the first moment |

```yaml title="deployment.yaml"
readinessProbe:
  httpGet: { path: /.ready, port: 3000 }
  periodSeconds: 5
```

## Is all well?

`ready` says nothing of a job that has waited for an hour. On the server, in the folder of the app, ask for that:

```sh
npx fw-dev state
```

```text
Release 0.1.0, 45c8379d.sock: ok
  database: ok, since before the start
  jobs: ok, since before the start, 0 failed in the last 24 hours
  log: ok, since before the start
  numbers: ok, since before the start, off
```

| Part       | It is a problem if                                                                                                                |
| ---------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `database` | It does not answer, or it does not fit this version of the app                                                                    |
| `jobs`     | A job has been due for over a minute and nobody works on it, or [work at a fixed time](../core/jobs.md#at-fixed-times) has failed |
| `log`      | Lines were lost, or nobody reads the output any more                                                                              |

For each problem, it says since when and what to do. The exit code is 0 only if all is well, so a program can ask every minute, and `--json` gives the same as data. `numbers` is for something that does not exist yet, and is always `ok`.

## Stop and replace it

Stop the app with `SIGTERM`, as Docker, systemd and Kubernetes do, or with Ctrl+C:

| After      | What happens                                                                                 |
| ---------- | -------------------------------------------------------------------------------------------- |
| At once    | `/.ready` says no. Requests are answered as before, so whoever sends them has time to notice |
| 5 seconds  | No new connection is taken                                                                   |
| 30 seconds | What still runs is broken off. A job that was not done begins again on another server        |
| 40 seconds | The end                                                                                      |

So give it 45 seconds before you use force. Docker waits only 10 and Kubernetes 30: `docker stop --time 45`, or `terminationGracePeriodSeconds: 45`.

**To replace a version without a failed request,** start the new one, wait until it is `ready`, and then stop the old one. Run [`migrate expand`](../data/migrations.md) before that: the old version goes on with the new tables.

## Not there yet

An address that says whether the process lives, and checks of your own. For the first one, take `/.ready` with a long patience, or let the app be started again when it ends: it ends by itself after an error that it cannot survive.

[Numbers](./numbers.md) about requests, jobs and the database go to your monitoring with one package and one address.

## Related

- [Logs](./logs.md) · [Settings and secrets](./settings.md) · [Migrations](../data/migrations.md)
- Reference: [`fw-dev state`](../reference/cli/state.md) · [`fw-dev start`](../reference/cli/start.md)

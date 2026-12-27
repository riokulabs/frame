<!-- Made from the code by: node scripts/reference/write.ts. Change the code or scripts/reference/texts/, and run it. -->

# Log events

In production, the app writes one line of JSON for each event to its standard output. In development, the window of `dev` says it in words, and has a line for each request.

An entry never holds a text that somebody has typed, no value of a record and no secret. So you can hand the log to others. It has IDs, codes and names from your code: `request` is the number that the caller got with the error, and `error` has the code and the place in your code.

`error` is for what somebody has to look at, `warn` for what can become a problem, and `info` for the rest.

## A request that failed

In production, each of them has an entry too, and its `event` is the code that the caller got. In the log, this is one line:

```json
{
  "time": "2026-12-27T09:12:58.114Z",
  "level": "info",
  "event": "request.unknown_address",
  "release": "…",
  "request": "…"
}
```

So `access.denied`, `input.invalid` and all other codes stand in the log, but not in the table below. [Routes](../core/routes.md#errors) says what the most frequent ones mean. The level says whose fault it is: `info` that of the caller, `error` that of the app or its database. `code.unknown` is a code that the framework does not know, for example from a plugin.

## All other events

| Event                        | Level | Values                                       | What it is                                                                                                                                                                                                        |
| ---------------------------- | ----- | -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `action.hook_skipped`        | warn  |                                              | A hook with `optional: true` failed, and the action went on without it. Repair the hook.                                                                                                                          |
| `action.output_cut`          | warn  |                                              | An action returned a field that its `output` does not name. The caller did not get it. Add it there, or take it out.                                                                                              |
| `action.context_ended`       | warn  |                                              | Code used `data` or another part of what it got after it had ended. Look for a missing `await`.                                                                                                                   |
| `log.missing`                | warn  | `dropped`; `seconds`                         | So many entries were lost, because whoever reads the log was too slow. `seconds` says since when.                                                                                                                 |
| `server.listening`           | info  | `port`                                       | The app takes requests, at this port.                                                                                                                                                                             |
| `security.allowed`           | info  | `setting`: signUp                            | Something is open that is closed by default: strangers can sign up. If you did not mean that, set `signUp` to `false`.                                                                                            |
| `server.unknown_proxy`       | warn  |                                              | Requests come through a program that the setting `proxies` does not name. So everybody behind it counts as one sender. Name it there.                                                                             |
| `server.sender_unknown`      | error |                                              | A program that runs the app inside itself handed in a request without the address of its sender. Such a request fails.                                                                                            |
| `action.failed`              | error |                                              | The code of an action threw an error, and nothing was saved. `error` has the place.                                                                                                                               |
| `job.failed_try`             | warn  | `id`; `try`                                  | A job did not succeed, and is tried again. `try` says which try it was.                                                                                                                                           |
| `job.failed`                 | error | `id`; `try`                                  | A job has failed for good. Repair the cause, then start it again with `fw-dev jobs retry`.                                                                                                                        |
| `server.broken_off`          | warn  | `requests`                                   | So many requests took too long, or still ran when the app had to stop. They may have saved something.                                                                                                             |
| `job.broken_off`             | warn  | `jobs`                                       | So many jobs still ran when the app had to stop. Another server begins them again.                                                                                                                                |
| `job.unknown`                | warn  |                                              | A job waits, and this version of the app has none of this name. Bring it back, or let a server that has it run.                                                                                                   |
| `job.not_taken`              | warn  |                                              | The database does not answer, so no job begins. The app tries again by itself.                                                                                                                                    |
| `system.unexpected`          | error |                                              | Nobody caught an error in the server, in a route or in a plugin. `error` has the place.                                                                                                                           |
| `run.warning`                | warn  |                                              | Something is not as it should be, and does not keep the app from running. `error` has the code.                                                                                                                   |
| `request.runs_on`            | warn  |                                              | The code of a route still runs 30 seconds after its answer. Look for work that belongs in a job.                                                                                                                  |
| `database.waiting`           | warn  |                                              | The app cannot use its database yet, and tries again by itself. Often `fw-dev migrate expand` is missing.                                                                                                         |
| `database.sign_failed`       | warn  |                                              | The app could not write into the database that it is still running, and tries again.                                                                                                                              |
| `database.few_months`        | warn  | `months`; `reason`: held, not_allowed, other | The tables of the history have no room prepared for the coming months. `reason` is `not_allowed` if the account of the app lacks a right: run `fw-dev migrate expand`.                                            |
| `database.old_keys_kept`     | warn  | `reason`: held, not_allowed, other           | Old `Idempotency-Key`s could not be deleted for 3 days. The tables grow, and nothing else happens.                                                                                                                |
| `database.old_trash_kept`    | warn  | `reason`: held, not_allowed, other           | What was deleted more than 30 days ago could not be removed for good, for 3 days.                                                                                                                                 |
| `database.slow_clock`        | warn  | `duration_ms`                                | The database was slow to say what time it is, so the times of this server can be a little off.                                                                                                                    |
| `database.many_connections`  | warn  | `connections`; `allowed`                     | All running apps together may open more connections than the database allows. Lower `databaseConnections`, run fewer of them, or let the database allow more.                                                     |
| `database.names_off`         | warn  |                                              | The database did not keep a statement that the app had prepared, as behind PgBouncer. Everything works, only a little slower. Set `max_prepared_statements` of PgBouncer to 100 or more, and start the app again. |
| `database.keys_not_read`     | warn  |                                              | The app could not read the keys for tokens again. A key that was ended meanwhile counts here for up to a minute more.                                                                                             |
| `database.damaged_token_key` | error | `key`                                        | A key for tokens in the database is damaged, so the tokens that were made with it are refused. Put this row of `sys_token_key` back from a backup. The other keys go on.                                          |
| `live.look_failed`           | warn  |                                              | The app could not look for changes, so pages with live updates hear of none for now. It tries again by itself.                                                                                                    |
| `app.release_too_old`        | error |                                              | The database belongs to a newer version of the app by now, so this one stops.                                                                                                                                     |
| `app.list_elsewhere`         | error |                                              | The app was switched to several companies while this server did not answer, so it stops. Start it with the new settings.                                                                                          |
| `state.no_socket`            | warn  |                                              | `fw-dev state` cannot ask this app how it is, because a file in `.run` could not be made. The app itself works.                                                                                                   |
| `log.unknown_event`          | warn  |                                              | A part of the framework wrote an entry that is in no list. Please report it.                                                                                                                                      |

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

---

## action.hook_skipped

A hook with `optional: true` failed, and the action went on without it. Repair the hook.

## action.output_cut

An action returned a field that its `output` does not name. The caller did not get it. Add it there, or take it out.

## action.context_ended

Code used `data` or another part of what it got after it had ended. Look for a missing `await`.

## log.missing

So many entries were lost, because whoever reads the log was too slow. `seconds` says since when.

## start.app

The app has started: its name and version, that of the framework, and the mode it runs in. A version that is missing is `none`.

## start.database

Which database the app uses, and in which version. Whose database it is does not stand there.

## start.plugin

A plugin runs. `plugin` in the entry says which one.

## start.sign_up_off

Nobody can sign up by themselves. That is the default.

## start.hook_rests

A hook of the app does not run, because no plugin brings the action that it waits for. `on` is that action.

## app.running

The app answers requests, so many milliseconds after its process began.

## stop.begun

Somebody asked the app to stop. `requests` still run, and get their answers first.

## stop.done

The app has stopped. After an app that was running or waiting, this is always the last entry, unless something else ended the process.

## run.problem

Why the app does not start, or what it left undone at its end. `error` has the code, and standard error the text with what to do.

## server.listening

The app takes requests, at this port.

## security.allowed

Something is open that is closed by default: strangers can sign up, or pages of other websites can use the app. `setting` says which, and `count` how many addresses are named. If you did not mean that, set `signUp` to `false`, or take the address out of `allowOrigins`.

## server.unknown_proxy

Requests come through a program that the setting `proxies` does not name. So everybody behind it counts as one sender. Name it there.

## server.sender_unknown

A program that runs the app inside itself handed in a request without the address of its sender. Such a request fails.

## action.failed

The code of an action threw an error, and nothing was saved. `error` has the place.

## job.failed_try

A job did not succeed, and is tried again. `try` says which try it was.

## job.failed

A job has failed for good. If its code gave up, `text` and the values are what it gave to `giveUp`. Repair the cause, then start it again with `fw-dev jobs retry`.

## server.broken_off

So many requests took too long, or still ran when the app had to stop. They may have saved something.

## job.broken_off

So many jobs still ran when the app had to stop. Another server begins them again.

## job.unknown

A job waits, and this version of the app has none of this name. Bring it back, or let a server that has it run.

## job.not_taken

The database does not answer, so no job begins. The app tries again by itself.

## system.unexpected

Nobody caught an error in the server, in a route or in a plugin. `error` has the place.

## run.warning

Something is not as it should be, and does not keep the app from running. `error` has the code.

## request.slow

The beginning of an answer took `slowMs` or longer. [Slow requests](../online/logs.md#slow-requests) says what the values mean.

## request.slow_more

So many more requests were slow in the same second. The log has only ten of them.

## request.runs_on

The code of a route still runs 30 seconds after its answer. Look for work that belongs in a job.

## database.waiting

The app cannot use its database yet, and tries again by itself. Often `fw-dev migrate expand` is missing. It comes again after each minute: `seconds` says since when it waits, and `serverCode` what the server answered, such as `28P01` for a wrong password.

## database.sign_failed

The app could not write into the database that it is still running, and tries again.

## database.few_months

The tables of the history have no room prepared for the coming months. `reason` is `not_allowed` if the account of the app lacks a right: run `fw-dev migrate expand`.

## database.old_keys_kept

Old `Idempotency-Key`s could not be deleted for 3 days. The tables grow, and nothing else happens.

## database.old_trash_kept

What was deleted more than 30 days ago could not be removed for good, for 3 days.

## database.old_months_kept

A month of the history that is older than `keepHistory` or `keepValues` could not be emptied for 3 days. Nobody is shown it, but it still stands in the database.

## database.old_months_waiting

More than one month of the history is too old, and one of each table goes each night. That is right after an app was off for long, or after you made `keepHistory` or `keepValues` shorter. If a setting is wrong, correct it now: what is still there is shown again. `first` and `last` are months such as `202612`.

## database.slow_clock

The database was slow to say what time it is, so the times of this server can be a little off.

## database.many_connections

All running apps together may open more connections than the database allows. Lower `databaseConnections`, run fewer of them, or let the database allow more.

## database.names_off

The database did not keep a statement that the app had prepared, as behind PgBouncer. Everything works, only a little slower. Set `max_prepared_statements` of PgBouncer to 100 or more. On MariaDB, set `max_prepared_stmt_count` to 100 for each connection that `max_connections` allows. Then start the app again.

## numbers.not_sent

What the app measures did not arrive at your [monitoring](../online/numbers.md). The app goes on, and tries again each minute. Look whether the tool runs, and whether the address and the key are right.

## numbers.sent_again

It arrives again. `failed` says how many sendings did not. The numbers count from the start of the app, so only the moments between are missing.

## traces.not_sent

[Traces](../online/traces.md) did not arrive at your tool, or there were too many at once. The app goes on, and tries again every 5 seconds. Look whether the tool runs, and whether the address and the key are right. If there are too many, set a smaller share in `OTEL_TRACES_SAMPLER_ARG`.

## traces.sent_again

All arrive again. `dropped` says how many traces are missing.

## database.keys_not_read

The app could not read the keys for tokens again. A key that was ended meanwhile counts here for up to a minute more.

## database.damaged_token_key

A key for tokens in the database is damaged, so the tokens that were made with it are refused. Put this row of `sys_token_key` back from a backup. The other keys go on.

## processes.running

All processes of this start answer requests. The one that you started writes it, so it has no `process`.

## live.look_failed

The app could not look for changes, so pages with live updates hear of none for now. It tries again by itself.

## app.release_too_old

The database belongs to a newer version of the app by now, so this one stops.

## app.unknown_database

The database has tables of the framework, and nothing in it says for which version they are, such as after half a restore. So the app stops. Bring back the whole backup.

## app.list_elsewhere

The app was switched to several companies while this server did not answer, so it stops. Start it with the new settings.

## state.no_socket

`fw-dev state` cannot ask this app how it is, because a file in `.run` could not be made. The app itself works.

## log.unknown_event

A part of the framework wrote an entry that is in no list. Please report it.

## process.ended

One of several processes has ended, and nobody had asked it to. `againIn` says in how many seconds the next one starts. Its own lines before this one, with the same `process`, say why. A `signal` such as `SIGKILL` often means that the memory was full. With a `reason` such as `EAGAIN`, it could not be made at all: the computer has no memory or no room for one more process.

## process.silent

One of several processes has said nothing for 30 seconds, so it is ended and replaced. Look for code that never ends, such as an endless loop.

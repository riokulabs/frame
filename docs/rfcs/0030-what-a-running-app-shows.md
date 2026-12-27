# RFC 30: What a running app shows

Status: accepted

Stories: S-057.1 to S-057.4, S-052.4. The start of a safe app, S-057.5 and .6, is a design of its own

Decisions used: OPS-01, OPS-05, OPS-06, OPS-07, FND-05, TRU-07, TRU-09

Decisions added or changed: none

## Summary

Whoever runs the app gets three things. The **log** has one entry for each thing that went wrong, with a number that the person on the phone can read out. The **state** answers one question: is all well, and if not, since when and what to do. The **numbers** go to the tools that the operator has already.

None of them holds what a customer typed by accident. That is not a matter of searching for secrets and taking them out: a value gets in only if its type cannot hold a sentence. The code of the app can put a text in on purpose, with `shown`.

## Example

Ana's booking fails, and she sees a number:

```json
{
  "code": "action.failed",
  "message": "Something went wrong. Tell us this number.",
  "request": "0af7651916cd43dd8448eb211c80319c"
}
```

The operator searches for it. One line in the log, shown here on several:

```json
{
  "time": "2027-01-14T09:12:44.120Z",
  "level": "error",
  "event": "action.failed",
  "request": "0af7651916cd43dd8448eb211c80319c",
  "release": "2027.1.3",
  "workspace": "0191…",
  "caller": "member:0192…",
  "action": "booking.create",
  "error": { "at": ["actions/booking.ts:41:18"] }
}
```

The code of the app writes what it wants to find later. `log` is there beside `data`:

```ts
export const mailing = service("mailing", ({ log }) => ({
  async send(letter: Letter) {
    const answer = await fetch(address, { method: "POST", body: JSON.stringify(letter) });
    log.info("letter sent", { invoice: letter.invoice, status: answer.status });
    if (!answer.ok) log.warn("the mail company said no", { invoice: letter.invoice, to: shown(letter.to) });
  },
}));
```

Each line has the number of the request, the workspace and the caller by itself. In NestJS, `new Logger(MailingService.name)` writes the line, and the number of the request comes with a package for it or with code of one's own.

A plugin states what it records, in its manifest:

```json
"logs": { "sent": { "values": { "attempt": "integer", "result": ["accepted", "refused"] } } }
```

```ts
log.info("sent", { attempt: 2, result: "accepted" }); // the event is "mail.sent"
log.info("sent", { attempt: 2, to: "ana@example.com" }); // "to" is left out, and the entry says so
```

And the question whether all is well, with a command on the server:

```
$ app state
Problem: 1 of 4 parts
  release    2027.1.3
  database   ok       PostgreSQL 16.4, survives: crash (synchronous_standby_names is empty)
  jobs       PROBLEM  since 08:51. The oldest waits for 21 minutes. 14 failed
             Fix: look for "job.failed" in the log
  log        ok       nothing dropped
  numbers    ok       sent 40 seconds ago
```

## Rules

### The number

1. Each request, each job and each command that runs an action gets a number: 32 characters of `0-9a-f`, from `randomBytes` of Node.js. It is never taken from outside, or somebody could give two requests the same one. Whoever begins it makes the number, and hands it on as `request` in `ActionRequest` of RFC 23. `actions` makes none of its own, so all entries of one request have the same.
2. A job also has the number of the request that promised it, in its row. Its entries have both: `request` is that of the request, `run` its own.
3. Each answer that is a failure has the number as `request`, in `ActionFailure` of RFC 23. It takes the place of `number` there, so nobody has to read out one of two: the number of RFC 23 rule 34 is this one.
4. The number, the workspace, the caller and the action of the moment stand in one `AsyncLocalStorage`, so the entry of a plugin's service has them too. Only the log reads them, and [RFC 11](./0011-starting-and-stopping.md) rule 49, to see to which request an error belongs. Nothing else that decides anything does.

### The log

5. An entry is one line of JSON on standard output, made by `JSON.stringify`. In development it goes to the window, as RFC 54 says. A line break in a value is `\n` there.
6. The characters that RFC 8 rule 38 shows as a code are written as `\u` with 4 digits. So a terminal cannot be made to show something else.
7. An entry has `time` in UTC, `level` (`error`, `warn` or `info`), `event` and `release`, and, if there is one, `request`, `run`, `workspace`, `caller`, `action`, `actions`, `job`, `plugin`, `role`, `error`, `text`, `values`, `shown` and `leftOut`. `actions` says for each action by its name in how many requests it had begun (RFC 36 rule 41). `caller` is the kind and the ID. For a person or an agent of theirs it is an ID of a member or agent, never a name or an address. A system role has no ID, so there it is `system` alone. `action`, `job` and `plugin` are names from the catalog, `role` is one of the roles of the app, and `workspace` is an ID that the app has looked up. If somebody asks for one that does not exist, the field is absent: what they typed may be an address. `release` is the `version` in the `package.json` beside `app.config.json`, 1 to 64 of the characters `A-Za-z0-9.+-`. It is read once at the start. Without one, or with any other, it is `unknown`. In production, a warning then says so at the start, `app.release_missing` (RFC 20 rule 47), and the app runs.
8. Each request that fails gives one entry, with its code as `event`. Its level is `error` if the fault is ours, and otherwise `info`. Ours are `action.failed`, `action.hook_failed`, `action.undeclared`, `action.too_deep`, `action.too_slow`, `system.busy`, `system.unexpected`, `workspace.unavailable`, `system.outcome_unknown`, each code of `database.`, and every code that is not in the list of codes. Such a code is not written: `event` is then `code.unknown`.
9. A request that succeeds gives no entry of its own. In development, the window has a line for each request, which is no entry (RFC 54 rule 27). The numbers count it. What went wrong inside it still gives an entry, with the level `warn`, the number of the request and the name of the action or hook:

   | Event                  | When                                                                |
   | ---------------------- | ------------------------------------------------------------------- |
   | `action.hook_skipped`  | An optional before hook failed and was passed over (RFC 23 rule 24) |
   | `action.context_ended` | Code used its `ctx` after it had ended (RFC 23 rule 31)             |

   When a database cannot be reached any more, there is the entry `database.lost` with the code, and `database.back` with how long it took when it works again. Each comes once for each process, beside the entries of the requests (S-052.3).

10. An entry of the framework has only values of the types of rule 14. The names are in one table in the code, `events.ts`, with the type of each. An event that is not there does not compile.
11. `error` shows a thrown error by its code and its places. Its text, its name and its other properties never stand there, also in development: a driver or a plugin can put a customer's address into any of them (S-014, S-057.4). Only for a wrong question of the code (RFC 23 rule 34) there are `fields` too, such as `where.and[0].field`: those that have nothing but words of a question, names in the model and positions, such as the `[0]`, right behind a list. Any other is left out as a whole and counted in `leftOut` beside them, because code can pass on a key that a caller sent. If the code asked another server and did not reach it, there is `unreached` too: `refused`, `unknown_name`, `no_way`, `no_answer` or `broken_off`. It is a word of ours for a code of Node.js or its `fetch` on a fixed list, and names neither the server nor its address. In development, RFC 11 rules 46 and 47 show the message beside the entry, never in it.
    - `code` is its own property `code`, if it is one of the framework's own codes. Any other is left out: code of a plugin can put anything there. The code of a database server comes from `database`, which knows its form.
    - `at` has up to 10 places outside Node.js, found as in RFC 11 rule 26. Each is a path, a line and a column, without the name of a function. A path is shown from the folder of the app on, or from that of its package. If none is left after rule 12, `at` is `"not known"`.
    - Up to 3 causes stand below it, in the same form.
12. A place counts only if it is a file below the real folder of the app or of an enabled plugin, and that file has this line and this column (RFC 11 rule 42). The path of that file is written, never the text of the line. An error of `fetch` has no place, because Node.js makes it later. So the line that asked is noted when the request begins, by the `diagnostics_channel` of Node.js, and stands with the error with which that request failed.

### What a plugin records

13. `logs` in the manifest names each event: a word of lowercase letters, digits and `-`, with its `values`. At most 50 events with 20 values each. A wrong one gives `plugin.invalid_manifest`.
14. A value has one of these types: `integer`, `number`, `boolean`, `id` (a UUID), or a list of 1 to 50 words of at most 64 characters each. There is none for text. An entry of the framework can also have a name from a list that is fixed at the start, such as that of a server (RFC 48). The log compares it with the list, and leaves out any other. It can also have a version, and the code of a database server (RFC 54 rule 17). `logs` in a manifest can have none of these three types. The guide for plugins says that numbers are for counts and times: a phone number fits the type too.
15. A plugin has the same `log` as the code of an app, with `info`, `warn` and `error`: in every context, and in the object that its routes, services and jobs get. In place of a text, it gives the name of an event that its manifest states: `log.info("sent", { attempt: 2 })`. The event in the entry is `<key>.<event>`. The entry of a plugin always has `plugin`, and one of the framework about no plugin never has it. So `job.failed` of a plugin with the key `job` can be told from ours.
16. A value whose name was not stated, or that does not fit its type, is left out. The entry has the number of these values as `leftOut`, and not their names: a name can be made of what somebody typed. An event that was not stated gives the entry `log.unknown_event`, with the plugin.
17. In development, both throw `log.not_stated`, with the name and not the value.
18. `log` never throws for a plugin in production, and gives nothing back.
19. A `Secret` (RFC 10) fits no type. So it is always left out.

### What the code of the app records

53. `log` stands beside `data` in the object that code of the app gets: in a route, a rule around it, a service, a singleton and a job, and as `ctx.log` in an action and a hook. It has `info`, `warn` and `error`, each with a text and values. Nothing is stated before, so `app.config.json` has no `logs`, and rules 13 to 19 are about plugins alone.
54. The text has to be written out in the code. One that is put together while the app runs does not compile, and neither does a variable of which TypeScript knows only that it is a text. In the entry it is `text`, cut after 200 characters, and `event` is `app.log`.
55. A value is a number, `true` or `false`, `null`, an ID as the framework makes them (a UUID of version 7), or a word of the app: the name of a collection, a field, a state, an option of an `enum`, a role, an action or a job. So `status: invoice.status` is there, and the name of a customer is not. An object, a list and a date are none of these.
56. `shown(text)` puts any other text in. It takes one text, never an object, and stands directly at a name. Its first 200 characters are there. The entry has the names of these values under `shown`, so whoever keeps the log can find each entry that may hold something about a person.
57. No text that holds a secret of the app is ever there, also not with `shown`: the whole text is compared before anything is cut, and left out as a whole. So is a `Secret` itself.
58. At most 20 values, each with a name of up to 40 letters and digits that begins with a small letter. With more, the first 20 are there. The names have to be written out in the code, as the text has: `{ [input.key]: 1 }` does not compile.
59. What does not fit rules 55 to 58, 66, 67 and 70 to 72 is left out, and counted in `leftOut` without its name, because a name can be made of what somebody typed. It is never turned into something else. A value that is `undefined` counts as if it was not given, and is not counted.
60. In development, the window shows the values that production leaves out, each with its name and with "not in production". They go to the window alone, never into an entry, a file or what is sent, and rule 57 holds there too. If the mode is not known, it is production.
61. A value with the name `error` can be anything that was thrown. It is shown as rule 11 says, and nothing of its text. In development, the text stands beside it.
62. An entry is written at once, also if the change around it is not saved in the end, and for each try of an action again.
63. Outside of a request, such as in a singleton that is made or in a timer, the entry has no number.
64. `log` never throws and gives nothing back, whatever it gets, and it runs no getter of what it gets.
65. In the kit for tests, `app.logged` has the entries that the code of the app wrote, in their order and as production would have them. The type stands below.
66. **Types alone do not keep rules 54 and 58:** after `any`, everything compiles. So the text of rule 54 counts only if the app's own code has it as a text of its own, in any of the three kinds of quotes and read as JavaScript reads it, with `\n` and `\"`. The whole text is compared, before it is cut. A name counts only if it is a word there. At the start, the app reads the files with code in its folder once for that, without `node_modules`. A text that is not there is left out, and the entry has `at`, the place of the call, in its place. A text that stands in a package beside the app is not found, and the window says so in development.
67. A value whose name is that of a field with `personal: true` is left out, of whatever kind it is: a salary is a number, and `pregnant: true` says something about a person too. With `shown` it is there, as a text. The guide says that numbers are for counts and times.
68. For a plugin, `shown` does nothing: what it gives fits no type of rule 14.
69. The guide says what gets around these rules with good intent: `shown(error.message)`, because a driver writes the address of a customer into it.
70. A word that is an option or a state of a field with `personal: true` is left out, also if another field has the same word: `health: "pregnant"` says something about a person as a sentence does. With `shown` it is there.
71. A number has at most 15 digits before its point. That leaves out the number of a card, and no measured time.
72. A `bigint` is written as a number. `NaN` and `Infinity` are left out, because JSON has none of them.

### Nothing waits for the log

20. Entries are written with `process.stdout.write`, and nobody waits for it. Up to 8 megabytes (8,000,000 bytes) may wait there, by `writableLength`. Beyond that, an entry is dropped and counted.
21. When less than 4 megabytes wait again, the entry `log.missing` says how many were dropped, and since when: `seconds`, how long ago the first of them was dropped.
22. When the process ends, what still waits has 1 second, within the time of RFC 11. Then it is lost.
23. If standard output is closed, the app goes on without a log. The state says so. Any other error of a write, such as `ENOSPC` of a full disk, never ends the app: the entry counts as dropped, and the next one is tried again.
24. The problems at start and stop stay on standard error as text (RFC 11 rule 35). In production, they are also entries, with an error as in rule 11. "Is running" (RFC 11 rule 31) is the entry `app.running` then.

### Standard error, while the app runs

50. What an app writes to standard error while it runs waits for nobody either: errors, warnings, "waiting for the database", and in development the link and the mails. Rules 20 to 23 hold for it, with 8 megabytes of its own, so a full standard error costs the log nothing, and the other way round. Only before the app runs, and after it has stopped, does it write in a way that waits.
51. What is dropped is counted where it is missing. On standard error that is one line of text, once it is read again: "14 messages are missing here, the first 40 seconds ago." The log on standard output says nothing about it: in production, each error is an entry there as well.
52. At the end, all outputs together have the 1 second of rule 22, for what still waits and for the last report. Lines are written whole and in their order, so the report comes after what waited.

### The numbers

25. They are sent as OTLP over HTTP, once a minute, with the packages of OpenTelemetry (OPS-05). They are on if `OTEL_EXPORTER_OTLP_ENDPOINT` or `OTEL_EXPORTER_OTLP_METRICS_ENDPOINT` is set. Without one, nothing is counted and nothing sent. Of the process, only the name and the release of the app go along, and what the operator sets in `OTEL_RESOURCE_ATTRIBUTES`. The packages find out nothing else by themselves, such as the command with its arguments, the user or the computer.
26. These exist. Each other design adds its own to this table:

    | Name                           | Kind      | Labels                                                                  |
    | ------------------------------ | --------- | ----------------------------------------------------------------------- |
    | `http.server.request.duration` | Histogram | Those of the standard, with the pattern of the route and never its path |
    | `fw.action.duration`           | Histogram | `action`, `result`: `ok`, `refused` or `failed`                         |
    | `fw.job.duration`              | Histogram | `job`, `result`                                                         |
    | `fw.job.oldest_age`            | Gauge     | None                                                                    |
    | `fw.db.pool.wait`              | Histogram | None                                                                    |
    | `fw.db.transaction.retries`    | Counter   | None                                                                    |
    | `fw.log.dropped`               | Counter   | None                                                                    |

27. `result` is `failed` if the fault is ours by rule 8, and otherwise `refused`.
28. A label has only values that are known when the app starts: the names in the catalog, the routes, and the words above. Any other becomes `other`. So no label can hold a workspace, a person or a record, and their number does not grow.
29. The limit of combinations for each number is set to what rule 28 gives, plus 1. The packages put everything above their own limit of 2,000 into one, and an app with many actions would lose its labels.
30. If sending fails, no request notices. The entry `numbers.not_sent` comes once, and `numbers.sent_again` with how often it failed. The numbers count from the start of the process, so nothing is missing afterwards but the moments between.
31. `docs/operations/alerts.yaml` has the rules of S-057.3 for Prometheus: `fw.job.oldest_age` above 60 for 5 minutes, and more than 1 of 100 requests in `http.server.request.duration` with a status of 500 or above for 5 minutes. Every failure that is ours by rule 8 gets such a status, and no other does. Each names its page in `docs/operations/`, which says what to do.

### The state

32. The state has parts: `database`, `jobs`, `log`, `numbers`, and `mail` (RFC 51 rule 21). Each is `ok`, `problem` or `unknown`, with `since` and, for a problem, `fix`. The whole is `problem` if one part is, otherwise `unknown` if one is, otherwise `ok`. The release stands beside them.
33. The running app looks at each part every 15 seconds and keeps since when it is as it is. `since` is absent if that was before the process started, and the state then says "before the start". Another code is another problem. After `unknown`, `since` is the moment when it was seen again.
34. Each question looks again, at `database` and `jobs` one after the other on the connection beside the pool, and at the others with them. The looks of rule 33 go out in the middle between two signs of life, which use the same connection. What has no answer after 5 seconds is `unknown`, with the old `since` left out. No other look at this part begins until that one has ended, and a look uses no connection that a request could have. Questions that come meanwhile get the same answer, so many of them do not load a database.
35. `database` is a problem if it cannot be reached, with the code of RFC 16, also if that is the one with the list of companies. A server that answers that it is full is `unknown`. It is a problem too if `fits` (RFC 19) says that it is not ready for this release.
36. `jobs` has the age of the oldest job that is due and that nobody has taken, and how many failed in the last 24 hours. It is a problem above 60 seconds. A job that waits because its plugin is off is not due, and neither is one of a company that is not active. Failed ones of such a company do not count. All of it goes by the clock of the database. Schedules count too (RFC 43 rules 95 and 96).
37. `log` is a problem while entries are dropped, or if standard output is closed. `numbers` is one if sending failed for 5 minutes. If it is off, it is `ok`, and says "off".
38. No part names a workspace, a person or a record, with one exception: where a person has to do something for just that one, a later design may show its ID, and nothing more (S-040, S-074, S-078).

### What a saved change survives

39. Not built yet: until then the field is missing, and the command says that nobody looked at it. `database` also has `survives`: `server` (the loss of one server), `crash`, `nothing` or `unknown`, and `because`, the name of the setting that stands in the way of the next better one. It is read anew for each question, from the connection of the app itself. The first row that fits counts:

    | Engine     | What is found                                                                                                            | `survives` | `because`                      |
    | ---------- | ------------------------------------------------------------------------------------------------------------------------ | ---------- | ------------------------------ |
    | PostgreSQL | `fsync`, `full_page_writes` or `synchronous_commit` is `off`                                                             | `nothing`  | That one                       |
    | PostgreSQL | `synchronous_commit` is `local`                                                                                          | `crash`    | `synchronous_commit`           |
    | PostgreSQL | `synchronous_standby_names` is empty                                                                                     | `crash`    | `synchronous_standby_names`    |
    | PostgreSQL | `pg_stat_replication` has a row whose `sync_state` is `sync` or `quorum`                                                 | `server`   |                                |
    | PostgreSQL | It has a row whose `sync_state` is empty: the account may not see it                                                     | `unknown`  | `pg_read_all_stats`            |
    | PostgreSQL | Anything else                                                                                                            | `crash`    | `synchronous_standby_names`    |
    | MariaDB    | `wsrep_on` is on, `wsrep_cluster_status` is `Primary` and `wsrep_cluster_size` at least 2                                | `server`   |                                |
    | MariaDB    | `innodb_flush_log_at_trx_commit` is `0` or `2`, or `innodb_doublewrite` is off                                           | `nothing`  | That one                       |
    | MariaDB    | Anything else, also with half-synchronous copies: after `rpl_semi_sync_master_timeout`, MariaDB goes on without the copy | `crash`    | `rpl_semi_sync_master_timeout` |

40. If a value cannot be read, it is `unknown`, and never something better. The page for operators says that `pg_read_all_stats` also shows the running statements of every other database on that server, with their values.
41. A database with `nothing` or `unknown` gives the entry `database.can_lose_changes` at the start. The app starts all the same.

### Who may ask

42. The action `core.state.read` gives the state. It is a question without a record, and exists in every workspace. Its right counts only in the system workspace: a role elsewhere that names it gives `access.invalid_rule`, and everybody there, also an owner, gets `access.denied`. It is built with the design that makes the system workspace. Until then, the command of rule 46 is the only way.
43. A stranger gets `ready` or `not ready`, and `live` (RFC 36 rule 42), and nothing else. A server is ready from the moment that the plugins have started until a stop is asked for. A database that is down does not change that (OPS-04), or every server would be taken away at once.
44. A request over the network gets no more for coming from the same computer.
45. `runApp` opens a socket in the file system, `.run/<8 random hexadecimal digits>.sock` in the folder of the app. The number of the process would not do: two containers that share the folder often have the same one. The folder has the mode 0700. If it is there with another mode, that is set. If it belongs to somebody else, rule 48 holds. A link counts as that of somebody else, wherever it leads, and nothing behind it is looked at or changed. The app opens the socket before it says that it runs, and takes it away at its stop. Whoever connects gets the state as one line of JSON, and nothing that they send is read.
46. The command `state` asks each socket there, for 12 seconds at most, and shows one state for each process. With `--json`, `result.states` is the list of them (RFC 26 rule 9). Only files with a name of rule 45 that are sockets are asked or removed. What one answers is text of another program: more than 256,000 bytes count as no answer, and only the known parts in their right form are shown. A socket that refuses the connection belongs to a process that has ended, and is passed over. If the connection is taken and no answer comes, the process hangs: it is shown with its socket and the state `unknown`, and the text says that it does not answer. With `--json`, its entry has only `status` and `socket`. `runApp` removes a socket when it starts, if a connection to it is refused.
47. If there is none, or each one refuses, the command says that no app runs here, and looks at `database` itself: whether it can be reached, and what survives. It gives that without `since`. It reads only the settings of the database (RFC 26 rule 28) and loads no code of the app or of a plugin. So it also answers when the app does not start because a plugin fails or another setting is wrong (S-072.1). If a setting of the database is missing, it fails with `settings.missing`, which names it. Whether the tables fit this release, and every other part, is `unknown`.
48. If the socket cannot be made, because the folder cannot be written to or its path is longer than 100 bytes, also from the present folder, the app starts, with the entry `state.no_socket`. The command then does as in rule 47, and says that it could not ask a running app.
49. The exit code of `state` is 0 for `ok` and 1 otherwise.

## Tables and types

No tables. The row of a job gets the number of rule 2, in the design of jobs.

```ts
// contracts
export type LogType = "integer" | "number" | "boolean" | "id" | readonly string[];
export interface LogEvent {
  readonly values?: Readonly<Record<string, LogType>>;
}
// PluginManifest gets:          logs?: Readonly<Record<string, LogEvent>>;

// contracts, and passed on by sdk: for the code of an app and of a plugin (rules 15 and 53 to 72)
/** Without a field of its own that is private, any object would fit it. */
export declare class Shown {
  readonly #text: string;
  private constructor();
}
export declare function shown(text: string): Shown;
type LogValue = number | bigint | boolean | string | null | undefined | Shown;
/** A text that TypeScript does not know to the last letter is no key of its own, and so it is told apart. */
type Fixed<T extends string> =
  {} extends Record<T, 1> ? "Write the text out, and put what changes into the values." : T;
type Checked<V> = string extends keyof V
  ? "Write the names out."
  : {
      readonly [N in keyof V]: N extends "error"
        ? unknown
        : V[N] extends LogValue
          ? V[N]
          : "A number, a yes or no, an ID, or shown(text).";
    };
type Write = <const T extends string, const V extends object>(text: T & Fixed<T>, values?: V & Checked<V>) => void;
export interface Log {
  readonly info: Write;
  readonly warn: Write;
  readonly error: Write;
}

// testing: `app.logged` is a list of these
export interface LoggedEntry {
  readonly level: "error" | "warn" | "info";
  readonly text?: string;
  /** In place of a text that rule 66 left out. */
  readonly at?: string;
  readonly values?: Readonly<Record<string, number | boolean | string | null>>;
  readonly shown?: readonly string[];
  readonly leftOut?: number;
  readonly error?: ShownError;
}

export type AppMode = "production" | "development";

export interface StatePart {
  readonly status: "ok" | "problem" | "unknown";
  readonly since?: string;
  readonly fix?: string;
}
export interface AppState {
  readonly status: StatePart["status"];
  readonly release: string;
  readonly database?: StatePart & {
    readonly engine: "postgres" | "mariadb";
    readonly code?: string;
    readonly survives: "server" | "crash" | "nothing" | "unknown";
    readonly because?: string;
  };
  readonly jobs?: StatePart & {
    readonly oldestSeconds?: number;
    readonly failed?: number;
    readonly schedules?: readonly { name: string; code: string; since: string; workspaces: number }[];
  };
  readonly mail?: StatePart & { readonly reason?: string };
  readonly log: StatePart & { readonly dropped: number };
  readonly numbers: StatePart & { readonly sending: boolean };
}

// database
export function whatSurvives(
  database: Database,
): Promise<{ survives: "server" | "crash" | "nothing" | "unknown"; because?: string }>;
```

```
packages/core/database/src/connect/   survives.ts
packages/core/runtime/src/observe/    log.ts  events.ts  shown-error.ts  numbers.ts  current.ts
packages/core/runtime/src/state/      state.ts  watched.ts  parts.ts  socket.ts
docs/operations/                      alerts.yaml  jobs-wait.md  requests-fail.md
```

No other package writes to standard output or knows OpenTelemetry. `actions`, `data` and `database` go on giving what they have to say to a function that they get, such as `report` of RFC 23. Until the design of a safe start, `runApp` always takes `production`.

## Errors

| Code                      | When    | What to do                           |
| ------------------------- | ------- | ------------------------------------ |
| `plugin.invalid_manifest` | Rule 13 | Correct `logs`                       |
| `log.not_stated`          | Rule 17 | Name the event or value under `logs` |
| `access.denied`           | Rule 42 | Ask in the system workspace          |
| `access.invalid_rule`     | Rule 42 | Take the right out of this role      |

## Security and tenancy

- **What a customer typed:** rules 10, 11, 14, 16, 55, 59, 66 and 67. There is no type for text, so there is no entry to search through. The author of an app can put one in on purpose, with `shown`, and the entry says so (rule 56). Without that, they would take `console.log`, which hides nothing and has no number. Two ways remain. A plugin that means harm can turn text into numbers (FND-05). And what a plugin writes to standard output itself is not ours.
- **A name can be a value:** an object whose keys are addresses would bring them in as names. Rule 16 counts them only.
- **Lines that somebody made up:** rules 5 and 6. A program that reads line by line finds each entry whole.
- **Between workspaces:** the log and the state belong to the operator. A member never sees either.
- **Many failing requests from a stranger** fill the log, but no more than 8 megabytes wait in memory. The limits for requests are in S-056.
- **The socket** gives a reader of the folder nothing that the files and settings in it do not give already.
- **Two at once:** many questions for the state are one look (rule 34).
- **A crash:** entries that wait are lost. The log is no proof. The history is (S-049).

## Changes to other RFCs

- **RFC 9:** rule 5, the manifest may have `logs`.
- **RFC 11:** nothing changes. Its rules 41 to 47 say what the text on standard error shows once the app ran, and rule 11 here says the same for an entry.
- **RFC 20:** rules 40, 46 and 47 write entries in production.
- **RFC 23:** `ActionFailure` has `request` in place of `number`. The text that rule 34 puts into the report never reaches the log.
- **RFC 26:** the command `state` (rules 46 to 49). `create` puts `.run/` into `.gitignore`.

## What we did not choose, and why

| Alternative                                             | Why not                                                                                                                                          |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Recording text, and taking out what looks like a secret | An entry would say more. But a name or an illness looks like any other word                                                                      |
| The text of an error, with a warning in the guide       | Finding a fault takes longer without it. But drivers write the address of a customer into it, and the place in the code is there                 |
| Stating each event of the app in `app.config.json`      | It was so until 2026-12-26. Nobody writes three lines in another file for one line in the log. They take `console.log`                           |
| Any text in the log of the app, as in NestJS            | One word less. But an address of a customer then gets in by accident, and nobody can say afterwards in which entries                             |
| Finding the call in the file, to see the text there     | It would also know in which call. But it needs the place of each call, which takes longer than writing the line, and a map if the code was built |
| A second thread that writes the log                     | It would hold even if writing stopped the app. In a trial it does not: 936,000 bytes waited, and the timers of the app went on                   |
| A library for logs                                      | It brings levels, formats and targets that nobody asked for. What is needed here is a line of JSON and a limit                                   |
| Writing OTLP ourselves                                  | Two packages less. But the times, limits and repeats of sending are theirs, tested by many                                                       |
| A page for Prometheus to read                           | Many have it. But it needs a port or a protected address, and the collector of OpenTelemetry can offer that page from what we send               |
| Only the socket, or only a file, for the command        | A file is old when the app hangs. Without the fallback, the command says nothing when the app does not start, and that is when it is needed      |
| Detailed records of each request (traces) now           | They show which part was slow. No story asks for them yet. The number has the form of theirs, so they fit later                                  |

## Left out

- Traces, more detail for one workspace for a time, a list of watched workspaces, and an archive for support.
- Numbers of plugins.
- More than one database (S-028). `database` then becomes a list, and names each one without its workspace.
- A safe start, risks that were allowed by name, and what the state says of them (S-057.5 and .6).
- How jobs are stored, and the address at which `ready` is asked.

## How to test it

| Story   | Rules              | Test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| S-057.1 | 1 to 9, 20 to 23   | A request with a number of its own: it is not used. A job that fails. A reader that stands still for 4 seconds, while 10,000 entries come: the app answers, then `log.missing` with the right number. A closed output, and one that gives `ENOSPC` once. A request that succeeds with an optional hook that throws: one entry, with the same number as the entry of a plugin in it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| S-057.4 | 5, 6, 10 to 19     | One word that occurs nowhere else, in every field of a record, a question, a sign-in, a key of an object, the message, name, code and cause of a thrown error, and a made-up line of a stack. It is in none of the three                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| S-057.4 | 15, 53 to 72       | The one word again, as a value, in a name, in a thrown error and inside of an object: not there, and counted. With `shown`: there, and named. A secret of the app inside of a longer text with `shown`: not there. A state, an option and a role by their names. A getter that throws, a value that refers to itself, 21 values. After `any`: a text that is put together and a key that was sent, neither is there. A whole number of 16 digits, a measured time with 17 digits behind the point, a `bigint`, `NaN`, `undefined`, an option of a personal field that another field has too, `true` and an ID with the name of a personal field, a text of 201 characters and one in backticks, one named as a personal field, a UUID of version 4, a date. A secret behind the 200th character. Types: right lines, and wrong ones for a text and a name that are put together. An action that is tried twice. In development the same call shows all |
| S-057.3 | 25 to 31           | A collector in the test. 1,000 workspaces and 1,000 unknown actions: the number of combinations stays. A collector that is away and comes back. The rules are read by `promtool`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| S-057.2 | 32 to 38, 42 to 49 | A database that is down, one that does not answer, one not ready. An owner of an ordinary workspace. Two processes. A folder that cannot be written to. Of two processes one hangs, then the only one: `unknown` and the exit code 1. One that was killed: passed over. The command without an app, also with a plugin that throws while it is loaded and writes a file: the state comes, and there is no file. Without `databaseHost`: `settings.missing`. 100 questions at once: one look                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| S-052.4 | 39 to 41           | Each row of the table, in containers: one server, two with a copy, and an account without the right to see it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |

**Tried so far:** Node.js 26.15.1 on Linux, 1,000 lines of 1,000 bytes to a pipe whose reader stood still. The app went on, and the process ended when told to.

**Not tried yet:** the table of rule 39, and a path outside the app in rule 11.

## Changes

- 2026-12-23, rules 7, 20 and 21 say what the first code had to choose.
- 2026-12-23, by RFC 37: `core.description.read` is a right of the same kind as that of rule 42, but it counts in each workspace.
- 2026-12-23, by RFC 23 rule 42: `action.output_cut` is gone, because a further field makes the action fail.
- 2026-12-23, by RFC 48, rule 14: a name from a list that is fixed at the start.
- 2026-12-23, by RFC 51: the part `mail`, in rule 32.
- 2026-12-24, by RFC 54, rules 5, 9 and 14: the window in development, and versions in an entry.
- 2026-12-24, rule 7: where the release comes from. Rule 25 sends the same one.
- 2026-12-24, rules 50 to 52: standard error while the app runs. An app stopped for up to 1 second at each error if nobody read it.
- 2026-12-26, by RFC 31, rule 7: an entry can name a role of the app.
- 2026-12-26, rule 7: `actions`, which RFC 36 rule 41 asks for. Rule 36: schedules, by RFC 43.
- 2026-12-26, rules 33 to 36 and 39, from building the state: when `since` begins anew, a full server, companies that are not active, and that nobody looks at `survives` yet.
- 2026-12-26, rules 34, 45, 46 and 48, from building the command `state`: the order of the looks and when they go out, a `.run` that is a link, 12 seconds, and what of an answer counts.
- 2026-12-26, rule 11: the fields of a wrong question.
- 2026-12-26, rules 7, 13, 15 and the new 53 to 72: the code of the app writes to the log without stating it before. A text gets in only with `shown`.
- 2026-12-26, by [RFC 72](./0072-times-numbers-and-traces.md): rules 25 to 31 are the work of the package `@riokulabs/frame-telemetry`, no longer of the core. The table of rule 26 gets four more.

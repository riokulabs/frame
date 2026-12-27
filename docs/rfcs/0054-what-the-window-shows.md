# RFC 54: What the window shows

Status: accepted

Stories: S-103.1 to S-103.4

Decisions used: DEV-01, CON-16, DEV-03, OPS-06, OPS-07

Decisions added or changed: none

## Summary

The **window** is the terminal in which an app was started. In development it says what has started, and has one line for each request. With `--json`, a program gets the same facts, one JSON object on each line.

Both come from the same events. The app writes them for programs, and a second process, the one that was started, turns them into words. So no fact is in one form alone, and a terminal that takes nothing cannot hold up the app.

In production there is no second process. The events of the start, the waiting and the stop are entries of the log (RFC 30), and a request that succeeds has none.

## Example

Tom starts his help desk, opens the link, and saves a ticket. Then his own action has a bug:

```
help-desk 0.3.0, framework 0.1.0, in development
Database: PostgreSQL 18.1, desk@localhost:5432
Plugin: rest 0.1.0
Plugin: csat 1.2.0
Signing up is off: core.signUp
This app runs in development. It answers only this computer, and only through this link:
  http://localhost:3000/.try/8Jx0…
Next: make the first member, with "member add --roles owner"
help-desk is running at http://localhost:3000, after 1.4 seconds

09:12:41  GET  /tickets/:ticket/page  member:0192…  200  31 ms  1b2c7e90…
09:12:44  POST  ticket.create  member:0192…  201  12 ms  0af76519…
09:12:51  action.failed in ticket.close, at actions/close.ts:14:9  4bf92f35…
  the error says: Cannot read properties of undefined (reading 'id')
09:12:51  POST  ticket.close  member:0192…  500 action.failed  8 ms  4bf92f35…
```

His assistant starts it with `start --json`. In place of the line about the database, it reads this, shown here on several lines:

```json
{
  "time": "2027-01-14T09:12:43.120Z",
  "level": "info",
  "event": "start.database",
  "release": "0.3.0",
  "values": { "engine": "postgres", "version": "18.1", "targetLeftOut": true }
}
```

## Rules

### Two processes

1. `start` finds the mode from the settings of the target alone (RFC 26 rule 28, RFC 31 rule 1). In production, or if they cannot be read, it runs the app in its own process, and rules 2 to 9 do not hold.
2. In development it runs the app in a child process, and is the window of it. The app writes its events to a pipe of its own, one JSON object on each line, and the window reads them.
3. The child has an empty standard input. Its standard output and standard error are pipes to the window.
4. The child has a process group of its own, so Ctrl+C reaches the window alone. The window passes on each SIGINT and SIGTERM once.
5. If the pipe of the events is closed on the side of the window, the app stops as after SIGTERM. So none stays behind when the window was killed.
6. The exit code of `start` is that of the app. If a signal ended the app, there is the problem `app.process_ended`, which names the signal, and the code is 1. If the window had passed on a stop before that, it is no problem, and the code is 0.
7. The child gets the options with which Node.js was started. If a debugger listens in the window, the window closes it before. So the debugger finds the app.
8. The app writes its events by RFC 30 rules 20 to 22. If the window takes nothing, the app goes on, and `log.missing` later says how many are gone. What code prints itself has no such limit, as in every program of Node.js.
9. With `--json`, the window writes to its own standard output by the same rules.

### Two forms

10. Without `--json`, the window shows each event in words, on standard error. Only `app.running` goes to standard output. The words can change with every release.
11. With `--json`, each event is one line on standard output, and nothing else is written there or to standard error. It has the form of RFC 30 rules 5 to 7. `values` can hold texts here, by the table of rule 15.
12. What the code of the app, a plugin or a package prints goes to the same output of the window, unchanged. With `--json`, each line of it is the event `window.printed`, with `output` (`stdout` or `stderr`) and `text`. A line of more than 8,000 characters becomes several.
13. `--json` changes nothing in production.
14. A wrong option or command, `cli.no_app`, and `app.config_not_loaded` are answered before there is a window. With `--json`, that is the one object of RFC 26 rule 9.

### The events

15. These are the events. Those marked with P are entries in production too. `events.ts` (RFC 30 rule 10) has them all, with the type of each value.

    | Event               | P   | When                                    | `values`                                                                                      |
    | ------------------- | --- | --------------------------------------- | --------------------------------------------------------------------------------------------- |
    | `start.app`         | P   | Rule 18                                 | `app`, `version`, `framework`, `mode`                                                         |
    | `start.database`    | P   | Rule 18, if the app has one             | `engine`, `version`, and in development `targetLeftOut`                                       |
    | `start.plugin`      | P   | Rule 18, for each plugin                | `version`. The entry has `plugin`                                                             |
    | `start.sign_up_off` | P   | Rule 18, if `core.signUp` is `false`    | `setting`: `core.signUp`                                                                      |
    | `start.hook_rests`  | P   | Rule 18, for each hook that rests       | `hook`, `on` if a plugin of the app would have to bring it                                    |
    | `security.allowed`  | P   | Rule 18, for each risk (RFC 31 rule 25) | `setting`, for a list `entries`: how many                                                     |
    | `window.link`       |     | Rule 18                                 | `link`                                                                                        |
    | `start.next`        |     | Rules 21 to 23                          | `do`, `command`, `needs`                                                                      |
    | `app.running`       | P   | Rule 18                                 | `milliseconds`, and in development `address`                                                  |
    | `start.again`       |     | Rule 20                                 | `milliseconds`                                                                                |
    | `run.problem`       | P   | Each problem of the report              | `where`, `message`, `fix`. The code is in `error`                                             |
    | `run.warning`       | P   | Each warning                            | The same                                                                                      |
    | `database.waiting`  | P   | Rules 24 and 25                         | `serverCode`, `seconds`, and in development `where`, `message`, `fix`. The code is in `error` |
    | `database.lost`     | P   | RFC 30 rule 9                           | The code is in `error`                                                                        |
    | `database.back`     | P   | RFC 30 rule 9                           | `seconds`: how long it was away                                                               |
    | `stop.begun`        | P   | Rule 26                                 | `requests`: how many still run                                                                |
    | `stop.done`         | P   | Rule 26                                 | None                                                                                          |
    | `request.ended`     |     | Rules 27 to 36                          | `method`, `kind`, `name`, `status`, `code`, `milliseconds`, `brokenOff`, `stranger`           |
    | `job.ended`         |     | Rule 37                                 | `result`, `milliseconds`                                                                      |
    | `window.error`      |     | RFC 11 rule 46                          | `messages`: that of the error and of up to 3 causes                                           |
    | `window.mail`       |     | RFC 51 rule 4                           | `to`, `subject`, `text`                                                                       |
    | `window.printed`    |     | Rule 12                                 | `output`, `text`                                                                              |

16. In production, `run.problem` and `run.warning` have no `values`. What RFC 11 and 20 write to standard error stays there beside the entries.
17. RFC 30 rule 14 gets two more types that only the framework has. `version` is 1 to 64 of the characters `A-Za-z0-9.+-`, and a version that is absent or has another form is `none`. `server_code` is 1 to 64 of the characters `A-Z0-9_`, and comes only from `database`, which knows the form of its servers. `app`, `hook` and `on` are names from a list that is fixed at the start.

### The start

18. When the app is running, the window has the events of the start, once, in the order of the table: from `start.app` to `app.running`. If the app never runs, there is none of them. Problems, warnings and waiting come when they happen.
19. The name of the target stands in the words of `start.database`, and only if a person is there (RFC 26 rule 12). Otherwise the words say that it was left out. The window takes it from rule 1, and the app does not send it. `targetLeftOut` is always `true`. No other line has the name.
20. When a saved file starts the app anew (S-090), `start.again` takes the place of `app.running`. Of the other events of the start, only those come again whose values differ from those of the last start.
21. `start.next` comes only if no workspace has an active member, and the app has a database. If the question for it fails, there is none.
22. The first line that fits counts. `command` begins with the name of the program:

    | When                                           | `do`             | `command`                                          | `needs`     | Words                                                             |
    | ---------------------------------------------- | ---------------- | -------------------------------------------------- | ----------- | ----------------------------------------------------------------- |
    | `core.workspaces` is `many`, and there is none | `make_workspace` | Absent, until there is a command for it            | Empty       | Make the first workspace                                          |
    | Somebody has an account                        | `add_member`     | `["fw", "member", "add", "--roles", "core.owner"]` | `--address` | Make yourself a member, with the address with which you signed up |
    | `core.signUp` is `true`                        | `sign_up`        | Absent                                             | Empty       | Open the link, and sign up                                        |
    | Otherwise                                      | `add_member`     | `["fw", "member", "add", "--roles", "core.owner"]` | Empty       | Make the first member                                             |

23. `needs` names each option whose value only the person knows. With `many`, `add_member` also needs `--workspace`. The address of an account is in no event.
24. `database.waiting` comes at each change of the reason (RFC 20 rule 40), and again whenever 60 seconds have passed since the last one.
25. `seconds` counts from the first try. `serverCode` is the code that RFC 20 rule 40 adds, of the type `server_code`. It is there in production too.
26. `stop.begun` comes at the first stop, if the app was running. `stop.done` is the last event of an app that was running or waiting, unless something else ended the process (RFC 11 rule 38).

### Each request

27. In development, each request gives one `request.ended` when its answer was sent or its connection is closed, whichever comes first. `/.ready` and `/.live` give none.
28. `request` in the event is the number of RFC 30 rule 1, so the one in the answer of a failed request.
29. `kind` and `name` say what was asked for. The first line that fits counts:

    | What happened                                                                      | `kind`       | `name`                                                                                |
    | ---------------------------------------------------------------------------------- | ------------ | ------------------------------------------------------------------------------------- |
    | A route of the app or of a plugin has the address, with this method                | `route`      | Its method and address as its author wrote them, or its file if a secret stands in it |
    | An edge began an action of the catalog                                             | `action`     | That of the first one                                                                 |
    | An edge asked for records of a collection, where only one with a given ID can come | `record`     | The collection                                                                        |
    | An edge asked for records of a collection                                          | `list`       | The collection                                                                        |
    | An edge has the address                                                            | `plugin`     | Its key                                                                               |
    | The address belongs to the framework                                               | `framework`  | A word of rule 30                                                                     |
    | Node.js could not read it                                                          | `unreadable` | Absent                                                                                |
    | Anything else                                                                      | `no_address` | Absent                                                                                |

30. The words are `start_page` for `/`, `link` for every address below `/.try`, `sign_up`, `new_password`, `sign_up_link`, `finish`, `sign_in`, `sign_out` and `who_is_signed_in` for those of RFC 45, and `browser_check` for the question of RFC 36 rule 21. That question counts before the address of an edge, because no edge hears of it.
31. The address is looked up for the event also if the request was refused before step 4 of RFC 36 rule 12. The answer does not change by that.
32. `caller` is that of RFC 30 rule 7, `user:<ID>` for somebody who is signed in and in no workspace of the request, and `nobody` if nobody was found out. At an open route nobody is asked for their workspace, so there it is `user:<ID>` too, or `nobody` if nobody had to find out.
33. `status` is that of the answer. `code` is that of its failure, by RFC 30 rule 8: one that is not in the list of codes is `code.unknown`.
34. `brokenOff` is `true` if the connection was closed before the whole answer was sent, or RFC 36 rule 38 broke the request off. `status` is absent if nothing was sent.
35. `stranger` is `true` if the answer was that of RFC 31 rule 15. The words then say that the link was not used. Otherwise its 200 would look like a success.
36. For what Node.js refuses (RFC 36 rule 8), `http` listens to `clientError`, sends the same status as before, closes the connection after it, and gives `request.ended` with a number of its own, `kind` and `status` alone. A connection on which no byte came gives none, and one connection gives one at most.
37. Each try of a job gives one `job.ended` in development, with `job`, `run`, and as `request` the number of the request that promised it. `result` is `done`, `again` if another try follows, or `failed` if none does. A try that is put back without counting (RFC 43 rule 57) gives none.
38. An entry of RFC 30 rule 8 is shown in development only if something was thrown that is no refusal (RFC 23 rule 23). It comes before `request.ended`, and has the same number, the action, and `error` with the places. `window.error` comes after it, with that number too. Two failures at the same time are told apart by it.
39. All other entries of RFC 30, also those of `ctx.log`, are shown in development in both forms.

### What is in no event

40. No event but the four of rule 41 has a value, name, address or part of an address that came with a request. Rules 29 and 30 name only what is known at the start.
41. Four events can hold what a person typed, or let somebody in: `window.link`, `window.error`, `window.mail` and `window.printed`. None of them exists in production. A program that keeps the output leaves out every event that begins with `window.`.
42. `--help` of `start` says rule 41.
43. In words, each text is shown as RFC 9 rule 45 says, so none leaves its line. In JSON, RFC 30 rules 5 and 6 hold.

## Tables and types

No tables.

```ts
// contracts
export interface WindowEvent extends Omit<Entry, "values"> {
  readonly values?: Readonly<Record<string, string | number | boolean | readonly string[]>>;
}

// http: HttpReport gets this one, for rules 27 to 36
export interface RequestEnded<Asker> {
  readonly event: "request.ended";
  readonly request: string;
  readonly method?: string;
  readonly kind: "route" | "action" | "record" | "list" | "plugin" | "framework" | "no_address" | "unreadable";
  readonly name?: string;
  readonly who?: Asker | { readonly user: string }; // absent: nobody
  readonly status?: number;
  readonly code?: string;
  readonly milliseconds?: number;
  readonly brokenOff?: true;
  readonly stranger?: true;
}

// control-plane
export function whoIsThere(database: Database): Promise<"nobody" | "account" | "member">; // rule 21
```

`Entry` is that of RFC 30 rule 7. `method` is one of the names that Node.js knows (`http.METHODS`).

```
packages/core/cli/src/window/          window.ts  words.ts  printed.ts
packages/core/runtime/src/observe/     events.ts  log.ts
packages/core/runtime/src/run/         start-events.ts
packages/core/http/src/server/         asked-for.ts    
packages/core/control-plane/src/       who-is-there.ts
```

## Errors

| Code                | When   | What to do                                                                       |
| ------------------- | ------ | -------------------------------------------------------------------------------- |
| `app.process_ended` | Rule 6 | Look at what the app printed last. `SIGKILL` often means that memory was missing |

## Security and tenancy

- **What a customer typed:** rules 40 and 41. An error in the app's own code can repeat it, and so can what the code prints. That is why both are events of their own.
- **A secret that the app's own code prints** stands in `window.printed`, as it would in any terminal. RFC 11 rule 44 holds for `window.error`.
- **The link** lets in whoever reads it. A program that passes the output on passes it on too, and the help says so.
- **A stranger's request** has a line that says what it asked for. Only the window has it. The answer still says nothing.
- **Workspaces:** the window belongs to whoever started the app, and shows requests of all workspaces, by IDs alone.
- **Lines that somebody made up:** what code prints is wrapped with `--json`, so it cannot look like an event. In production it is not wrapped.
- **A crash of the app:** what it wrote before is in the pipe, and the window still shows it.

## Changes to other RFCs

- **RFC 11:** rule 31, in development the line also has the address and the time.
- **RFC 20:** rule 40, the reason comes again after 60 seconds.
- **RFC 26:** rule 2, `start` takes `--json`.
- **RFC 30:** rule 5, in development entries go to the window. Rule 9 holds for the log, and `request.ended` is none of its entries. Rule 14 gets `version` and `server_code`.
- **RFC 31:** rule 13, the event `window.link`. The output for programs is the window in another form, and no log.
- **RFC 36:** rule 8, `http` sends these answers itself. `HttpReport` gets `RequestEnded`.
- **RFC 45 and 51:** the mail that the window shows is `window.mail`.

## What we did not choose, and why

| Alternative                                                | Why not                                                                                                                              |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| One process, which writes to the terminal itself           | Simpler, and a debugger needs nothing. But somebody who pauses the terminal with Ctrl+S stops the app with it, and all requests wait |
| A thread that writes                                       | No second process. The app goes on, but cannot end while the terminal is paused                                                      |
| Replacing `process.stdout.write` to catch what code prints | A few lines. But it misses `writeSync` and every program that the code starts, and one such line breaks a reader of JSON             |
| The second process in production too                       | One way for both. But an operator then has two processes to watch, for a terminal that nobody pauses there                           |
| The address of each request, as other servers show it      | Everybody knows it. But it holds what was searched for and secrets of links                                                          |
| An option for more or fewer lines                          | Nobody asked for it yet. A program can filter by `event`                                                                             |

## Left out

- The process that follows saved files (S-090). Rule 20 says only what it shows.
- Colors, and choosing which events are shown.
- The state and the numbers (RFC 30), as they are.

## How to test it

| Story   | Rules        | Test                                                                                                                                                                                                                                                                 |
| ------- | ------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S-103.1 | 15 to 19     | An app with two plugins, on both databases, with and without a terminal. Without a version. With signing up off, a hook that rests and a risk, and with none of them. With a database that refuses: only the problem                                                 |
| S-103.1 | 21 to 23     | Each row of the table, and with a member: none. After the named step was done, the next start names the next one                                                                                                                                                     |
| S-103.1 | 24 to 26     | With a clock of the test: the same reason for 130 seconds gives three events. The database away and back with 20 failing requests: one each. A stop with a request that runs, one while waiting, and two                                                             |
| S-103.2 | 27 to 36     | One request for each row of rules 29 and 30, one refused at each step of RFC 36 rule 12, one broken off by each side, one with bytes that are no HTTP, after which the connection has ended, and a connection without a byte                                         |
| S-103.2 | 38           | Two actions that throw at the same moment: each place stands with the number of its own answer                                                                                                                                                                       |
| S-103.2 | 2 to 9       | In a container: a terminal that takes nothing, while 100 requests are answered. Ctrl+C once and twice. The window killed: the app ends. The app killed: code 1                                                                                                       |
| S-103.3 | 11 to 14, 16 | Code that prints with `console.log`, `writeSync` and a program of its own, without a line break at the end, and a line of JSON that looks like an event: every line is JSON, and the facts are those of the words. The same app in production, with `--json` and not |
| S-103.4 | 17, 40 to 43 | A mark in a record, a filter, a password, an address without an edge and a header: in no line but the four events. The password of the database and the key: in none. A line break in the names of the app and a plugin                                              |

**Tried so far** with Node.js 26.15.1 on Linux. An app that writes to a paused terminal stopped at once. With a thread it went on, and did not end. As a child process it went on and ended. It noticed within half a second that its window was killed. A debugger that was asked for in the window found the app. A replaced `write` missed `writeSync` and the output of another program. `clientError` came for bytes that are no HTTP, with 7 bytes read, and for a connection without a byte, with 0. Not tried on macOS and Windows.

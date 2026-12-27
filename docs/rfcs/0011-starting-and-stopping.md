# RFC 11: Starting and stopping

Status: accepted

Stories: S-014.1 to S-014.4

Decisions used: FND-02, FND-05, FND-11, OPS-04, OPS-07, CON-16, DEV-01

Decisions added or changed: none

## Summary

A plugin may have a `start` and a `stop`. After an app is loaded (RFC 9), its plugins start one after another, each after the providers that it needs. They stop in
the reverse order. Each has a time limit, and so has the whole stop. The app is running completely, or its process ends with a report.

`startApp` does this for a loaded app and ends no process, so it can be tested. `runApp` is the whole program: it loads, starts, listens for signals, reports and
ends the process.

## Example

```ts
export default definePlugin({
  key: "mail-a",
  provides: { "comm.notify": "1.2.0" },
  services: { "comm.notify": notify },
  async start(ctx, signal) {
    await pool.open({ signal }); // gives up when nobody waits any more
  },
  async stop(ctx) {
    await pool.close();
  },
});
```

`survey` needs `comm.notify`, so it starts after `mail-a`. Its `start` throws. `mail-a` is stopped, the process ends with exit code 1, and the developer reads:

```
error plugin.start_failed
  survey could not start.
  survey says: no template csat.invite
  Where: survey: file:///app/node_modules/survey/dist/index.js:14:11
  Fix: correct what survey says, or disable it.
```

## Rules

### The order

1. A plugin needs another when it needs a capability of which the other is the provider in the resolution. The resolution alone decides. A plugin that is its own provider there needs nobody for that. One that could provide a capability itself, while the app chose another plugin for it, needs that other plugin.
2. The start order is built one by one: next comes the plugin whose providers all stand in it already. If there are several, it is the one whose package name is first, comparing with `<`.
3. When plugins need each other in a circle, `resolve` (RFC 8) gives `plugin.circular_need`. It looks for circles only when it found no other problem.
4. All plugins that reach each other through their needs give one problem together. It names one circle: from the one with the first name, the shortest way back to it. Of several, it is the one whose
   list of names comes first. If a plugin needs several capabilities of the next one, the circle names the first of them. All of this compares with `<`.
5. Every enabled plugin takes part, also one that provides something and was not chosen.

### Starting

6. `start` and `stop` are optional functions of the plugin's code. In RFC 9, rule 38 gets these two names. Another value there gives `plugin.load_failed`.
7. `start` is called with the plugin's own context and an `AbortSignal`.
8. The next plugin starts when the promise of the one before is fulfilled. A plugin without `start` is ready at once.
9. `start` has 10 seconds. The time is measured, so a `start` that took longer has failed, also when it finished in the end.
10. A `start` that throws, or is not ready in time, gives `plugin.start_failed`. After that no other plugin starts.
11. When its time is over, the signal of that `start` is aborted.
12. After a failed start, the plugins that are ready are stopped by rules 15 to 21. The one that failed is not asked to stop.
13. The app is running when all plugins are ready and nobody has asked it to stop.

### Stopping

14. A stop is asked for by `stop()`, by a failed start, or by an error that nobody caught.
15. The plugins that are ready are stopped one after another, in the reverse order of the start. One without `stop` has finished at once.
16. `stop` is called once at most, with the plugin's own context. It has 5 seconds, measured as in rule 9.
17. A `stop` that throws, or has not finished in time, gives `plugin.stop_failed`. The next plugin is stopped all the same.
18. A whole stop has 40 seconds from the moment that it was asked for. After that, the plugin being stopped and each one that was not asked get `plugin.stop_failed`, with the reason "not finished in
    time" or "not asked". A plugin without `stop` is never among them. One that is still starting gets `plugin.start_failed`, with the reason "not ready when the stop ended".
19. A `stop()` while a stop is under way ends that stop at once, with the same problems as in rule 18. It does not matter what asked for the first: also after a failed start or an uncaught
    error, the first signal ends the stop.
    The server of RFC 36 is no plugin. If it throws while it stops, or has not finished when the whole stop ends, the report has `server.stop_failed`. It is there once at most, with the first reason. One that threw stands where that happened, and one that has not finished comes last. What the server does after a second `stop()` is no problem, also if it throws then: everything is broken off at that moment, so nearly every request would make it one. An error from before the second `stop()` stays in the report.

20. If a plugin is starting when a stop is asked for, its signal is aborted. The stop waits until its `start` settles or its 10 seconds are over, and only then stops the others.
21. In rule 20, a `start` that is fulfilled makes the plugin ready, so it is stopped first. One that throws after the abort is no failure. One that is not ready in time is.
22. From the moment that a plugin is asked to stop, a call to it by another plugin gives a promise that is rejected with `plugin.not_running`. A plugin without `stop` counts as asked when its turn
    comes. Its own calls to itself still work. This holds for every context, also for one that `contextOf` (RFC 9) gave before.

### An error that nobody caught

23. An uncaught exception, or a rejected promise that nobody handles, asks for a stop that has 5 seconds in all. Rule 48 has the one exception, for a promise in a request. If a stop is under way that has more time left, it now has 5 seconds.
24. This holds from the first `start` on, also before the app is running. Rule 20 then waits within these 5 seconds, and a plugin that is still starting when they end is reported as in rule 18.
25. It gives `app.uncaught_error`. More of them during the stop are counted, and the number is reported.

### A promise that nobody waited for in a request

This code is everyday code. If the invoice is hidden from the caller, the first `await` ends the route with 404. The refusal of the second question then comes through `nameOf`, where nobody waits any more:

```ts
const nameOf = async (data, id) => (await data.invoice.get(id)).name;

const [first, second] = [nameOf(data, params.one), nameOf(data, params.two)];
return [await first, await second];
```

48. A rejected promise that nobody handles does not count for rule 23 if it belongs to a request. It does not matter whose error it is, or whether the answer was sent already. With `await`, the same error would have ended this one request, and the app would have gone on. So the app knows no less about its memory than after that. Each try of a job counts as a request here, and so does whatever else runs code of the app for one caller, one event or one time of a schedule. A command of the terminal does not count, because it has a process of its own.
49. It belongs to the request in whose `AsyncLocalStorage` (RFC 30 rule 4) it was rejected. The framework opens this context around each request, before any code of the app or of a plugin runs for it. What is made once for all requests is made outside of every such context, also if a request is the first to need it: a connection to the database, and what `create` of a `singleton` (RFC 59) or a plugin gives for a capability.
50. An exception that is thrown where no promise takes it, such as in a `setTimeout`, always counts for rule 23, also in a request. It can break off code of Node.js or of a package in the middle, so nobody knows what is left behind.
51. A rejected promise that belongs to no request counts for rule 23. That is so for a timer that a plugin made in its `start`, and for a promise that something outside of the request rejects and that no code of the request stands around.
52. Before an action is saved, the event loop turns once after the last code of the app or of a plugin has ended. If a promise was rejected in this try of the action and still nobody handles it, the action fails with `action.failed` and nothing is saved, unless RFC 23 rule 29 gives a more exact error. Each try has a context of its own inside that of the request. So a promise that the request left behind before the action, or one that a first try left behind after a collision, does not count for it. A called action belongs to the try of the outermost one. A try of a job fails in the same way, and the next try follows as after any error. What the code caught later than Node.js expects does not count: `rejectionHandled` says so. An error after that changes nothing: what is saved stays.

    A before hook belongs to its action, because refusing is what it is often there for. Each has a context of its own, and what is rejected there counts from its beginning until the action is saved, in every try, also if the hook has ended long ago and did not run again for this try. The same look before saving sees it. It also comes for an action without code of its own, such as a plain `create`, if a before hook ran for it. The action then fails with `action.hook_failed` and the ID of the hook, as if the hook had thrown (RFC 23 rule 24). All this holds for the hooks of a called action too. A hook with `optional: true` never makes the action fail in this way: the log has the entry, and what the hook returned holds.
53. The log gets `app.not_awaited` with the number of the request, the route, the action or the job, the ID of the hook if it was one, the code of an error of the framework, and the place, by rules 41 to 45. It is a warning for a refusal, and an error for all that would have been `system.unexpected` with `await`. It is written one turn after the code of the request has ended or the request is over, and one turn after the error at the earliest, and only if nobody handles the promise by then. There are at most 10 entries for each request, and after its end one more in each minute.

    A question to `data` that is still open when a request ends, or that comes later, never settles, in a route as in an action (RFC 23 rule 31). So it gives no error here. One that comes after an answer was sent is logged in the same way, because an `await` was forgotten. If the caller had left, it is not.
54. Around an app that `createApp` made for another program, the framework has one listener for `unhandledRejection`, and one for `rejectionHandled` that only takes note. It comes with the first such app and stays, also after `close()`, because code of a request that was broken off can still go on. Several copies of the framework in one process, also of different versions, share it through a list behind `Symbol.for`. The name has the number of its form, and each copy adds how it knows its own requests. It takes what belongs to a request of one of them. If something else comes and nobody else listens, it throws the error, so that the program ends as it would without us. Other listeners of the program hear everything as always, also what belongs to a request, and may end the program for it. For exceptions there is no listener. A program that runs with `--unhandled-rejections=warn` ends too after an error that is not ours, unless it has a listener of its own. With `strict`, it also ends for a promise of a request.

### What a report shows of an error

Rules 26 to 30 hold for an app that never ran, also while it stops after a failed start. For one that ran, rules 41 to 43 hold.

26. Of any error it shows the message and the place: the first line of its `stack` after the message that names a place outside Node.js.
27. If its `cause` is an error, that is shown in the same way, and so on, up to 3 causes below the error itself. One further below is left out.
28. No other property of any of them is shown, and the report does not say that there is one.
29. The text is that of RFC 9 rule 47. A thrown value that is not an error has no place. If reading the place throws, it is left out.
30. RFC 9 rules 45 and 46 hold for all these texts. Loading (RFC 9 rule 32) shows a plugin's error by rules 26 to 29 too.

### What it shows once the app ran

41. From the moment of rule 13 on, a report shows nothing that an error says: not its message or name, no other property, and not a thrown value that is no error. The same holds for each of its causes. In place of rules 26 to 28 it says "The text of the error is left out, because the app was running." It has the `code` of the error and of up to 3 causes only if that is one of the framework's own, and their places by rule 42. For a wrong question of the code, it has the fields of RFC 30 rule 11.
42. The place is shown only if it is a file below the real folder of the app or of an enabled plugin, and that file has this line and this column. What is written is the path of the file that was found and the two numbers, never the text of the line: Node.js drops what stands behind a `?` or `#` in an address, and that can come from a customer. A text of a customer can also look like a whole place. If one of these is not so, or cannot be found out, the report says "The place is not known."
43. What the framework itself knows stays: its own code, the plugin, a limit that has passed, how many more errors there were.

### A secret in a message

44. A text that rules 26 to 29 would show, so a message, that of a cause or a thrown value that is no error, is left out if it contains the value of a secret setting, a secret of a `singleton` ([RFC 59](./0059-services-and-the-registry.md)), a key of the app or a secret of a workspace that this process has opened. The report then says "The text of the error is left out, because it contains a secret." A place that contains one is left out in the same way: a plugin can load a file with a secret behind the `?`. This holds before the app ran, also while a plugin is loaded (RFC 9 rule 32). It looks for the whole value as it is, in the message before that is cut or a character in it is replaced. A value that was already cut, or written in another form, is not found.
45. `LoadedApp` gets `holdsSecret(text)`, which answers yes or no. So nothing that writes a report gets the secrets themselves. It knows the three kinds of rule 44.
46. In development (S-057.5), one extra line on standard error, or the event `window.error` of RFC 54, shows the message of an error for which rule 41 leaves it out, and those of up to 3 causes. It shows no other property. A thrown value that is no error has no message, so it gets no line. The text is that of RFC 9 rule 47, behind the words `the error says:`. Rule 44 holds for it. If nothing says which mode it is, it is production, and there is no such line.
47. The line stands beside the report or the entry in the log, and never in one. Both stay as in production, and so does every answer to a request.

### The program

31. `runApp` loads the app, starts it, and prints one line on standard output when it is running: the name of the app and "is running". The name
    is shown in the form of RFC 9 rule 45.
32. SIGTERM and SIGINT ask for a stop.
33. A signal before the first `start` ends the process at once, with exit code 0: there is nothing to stop. The guard of
    RFC 9 rule 34 does not take that for the doing of a plugin that is being loaded. An error that nobody caught does so with `app.uncaught_error`, unless a plugin is being loaded
    (RFC 9 rule 33).
34. While the app is starting, running or stopping, `runApp` keeps the process alive. Without that, Node.js ends an app that has nothing open, and reports a success.
35. When the stop is over, or the app could not be loaded, `runApp` writes all problems to standard error, in the order in which they happened, and ends the process with `process.exit`. So nothing that a plugin left open keeps it
    alive.
36. The exit code is 0 when there is no problem, and otherwise 1. A plugin that left something open is no problem.
37. Whoever calls `runApp` calls it once in a process.
38. If something other than `runApp` ends the process with `process.exit` after loading, the exit code is 1 all the same. The problems so far and one more are written to standard error: `app.uncaught_error`, with the reason "ended the process". During a `start` or a `stop` it also says which plugin was starting or being stopped, and always that any code in the process may have done it. It never says that this plugin did: a timer of another one can end the process at that moment. So the guard of RFC 9 rule 34 stays until `runApp` itself ends the process. `endedFromOutside` gives these problems without a promise, because none settles any more once Node.js calls the listeners for `exit`.
39. When a stop is cut off, the plugin that was starting or being stopped comes first in the report, then those that were not asked, in the order in which they would have been stopped.

### Where it lives

40. The types are in `contracts`, `startApp` is in `kernel`, and `runApp` is in `runtime`. `startApp` takes the limits as an argument, for tests. `runApp` offers no way to change them.

## Tables and types

No tables. In `contracts`:

```ts
// RFC 8 and 9, each with the fields that this RFC adds:
export interface PluginCode {
  start?(ctx: PluginContext, signal: AbortSignal): unknown; // awaited
  stop?(ctx: PluginContext): unknown; // awaited
}
export interface LoadedApp {
  plugins: { name: string; key: string; folder: string; code: PluginCode }[]; // in the start order
  holdsSecret(text: string): boolean; // rule 45
}
export interface ResolveProblem {
  circle?: { plugin: string; capability: string }[]; // each needs this capability from the next, the last from the first
}

export type RunCode = "plugin.start_failed" | "plugin.stop_failed" | "server.stop_failed" | "app.uncaught_error";
export interface RunProblem {
  code: RunCode;
  plugin?: string;
  message: string;
  where: string[];
  fix: string;
}
export interface AppRun {
  running: Promise<boolean>; // false when it ends without having run
  stop(): void;
  fail(error: unknown): void; // rule 23
  ended: Promise<RunProblem[]>;
  endedFromOutside(): RunProblem[]; // rule 38: every problem so far and one more, at once
}
```

`ResolveCode` also gets `plugin.circular_need`. In such a problem `plugin` is the first of the circle, `capability` is absent, and all lists except `where` are empty. `PluginError` also gets `plugin.not_running`.

```ts
// kernel
export interface RunLimits {
  start: number; // milliseconds: 10_000
  stop: number; // 5_000
  wholeStop: number; // 40_000
  afterError: number; // 5_000
}
export function startApp(app: LoadedApp, limits?: Partial<RunLimits>): AppRun;
// runtime
export function runApp(appFolder: string): Promise<never>;
```

## Errors

| Code                   | When            | `where`                                               | `fix`                                                                                                                                                                                               |
| ---------------------- | --------------- | ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `plugin.circular_need` | Rules 3 and 4   | `<plugin>: requires["<name>"]` for each of the circle | Choose another provider for one of these capabilities, or disable one of the plugins                                                                                                                |
| `plugin.start_failed`  | Rules 10 and 18 | `<plugin>`, with the place of its error               | By reason: correct what the plugin says, the `fix` of the framework's own error if it is one, or find out what it waits for                                                                         |
| `plugin.stop_failed`   | Rules 17 to 19  | The same                                              | By reason. For "not asked": the plugins that took the time are named too                                                                                                                            |
| `server.stop_failed`   | Rule 19         | The place of its error, or none                       | Find out what the server waits for or says                                                                                                                                                          |
| `app.uncaught_error`   | Rules 25 and 38 | The place of the error. None for rule 38              | Handle the error there, or the `fix` of the framework's own error if it is one. That holds only before the moment of rule 13. For rule 38: look for `process.exit()` in the app and in every plugin |
| `app.not_awaited`      | Rule 53         | The place in the code of the app or of a plugin       | Write `await` before the call, or wait for several together with `Promise.all`                                                                                                                      |
| `plugin.not_running`   | Rule 22         | Not a file: the call                                  | Finish such calls before the plugin's own `stop` ends                                                                                                                                               |

## Security and tenancy

- **Who may do this:** whoever runs the process. No request starts or stops an app.
- **Data in errors:** drivers put values of records into properties such as `detail`. Rules 26 to 28 leave them out. A message can hold such values too, and nothing here can tell. So no text of a
  report may go into a reply to a request. Once the app ran, no message is shown at all (rule 41). A plugin that reads records while it starts can still have a value in one.
- **Limits stop mistakes, not attacks** (FND-05). Code that never pauses stops every timer here, and signals too. Whatever runs the process has to end it from outside.
- **Workspaces:** the context of `start` and `stop` belongs to no workspace.
- **Twice, two at once:** each process starts its app once. Two processes know nothing of each other, so a `start` has to expect that another process does the same at that moment.
- **A crash halfway:** when the process is killed, no `stop` runs. A plugin may not count on it.

## What we did not choose, and why

| Alternative                                           | Why not                                                                                                                                                                                             |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Starting plugins that do not need each other together | Faster with many slow ones. But one that computes makes the others look late, and the order of messages changes from run to run                                                                     |
| Letting the process end by itself                     | The clean way in Node.js. But one timer that a plugin forgot keeps it alive for ever, and each release then waits for the hard kill                                                                 |
| Asking a plugin that failed to start to stop          | It could close what it had opened. But its `stop` would have to work from every half-finished state, and the process ends anyway                                                                    |
| Stopping `mail-a` at once while `survey` still starts | Saves up to 10 seconds. But `survey` is closing what it opened, and may need `mail-a` for that                                                                                                      |
| Going on after an error that nobody caught            | The other requests would survive. But nobody knows what the error left behind in memory                                                                                                             |
| Catching the promise that `data` gives, for rule 48   | It covers only this one. `.then(…)` and an `async` function around it make a new one, and that ended the app for everybody                                                                          |
| Only refusals that the framework made, for rule 48    | Whoever sends an ID that does not exist can also make the code of the app read a field of `undefined`. With `await` that is a 500 for one caller, and behind a helper it would stop the app for all |
| Exceptions too, for rule 50                           | In a trial, a throw in a `setTimeout` named its request. But Node.js itself says that going on after one is not safe, and it is rare in the code of a request                                       |
| Showing the whole error                               | It helps in the search for a fault. It also prints the address of a customer                                                                                                                        |

## Left out

- Waiting for a database, answering requests, jobs, health signals, and the time for a load balancer. They get their place before and after the plugins, within the same 40 seconds.
- Keeping an exception in a request from stopping the app (rule 50).
- What the code of the app itself makes once, in a variable of a file and at its first use in a request: its later errors count for that request, and do not stop the app. The log goes on naming them. A `singleton` has no such limit.
- A bare promise that two requests share: if the second one rejects it, the error counts for the second. An `async` function around it names the first.
- The roles web, worker and migrate (FND-02). Until they exist, `runApp` has none.

## How to test it

`startApp` is tested in the test's own process, with limits of some milliseconds. `runApp` needs a process of its own for each test, which the test starts and signals itself.

| Criteria         | Rules        | Test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ---------------- | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S-014.1          | 1 to 8       | The list in every order. A call inside `start`. Circles of two and of three, two circles in one group, a plugin that is its own provider, one that provides what it needs while the app chose another, a circle beside a missing capability, and one in which a plugin needs two capabilities of the next                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| S-014.2          | 9 to 13      | One that throws, one that waits, one that computes too long. The signal is aborted, and plugins that come later have neither started nor stopped. A failed `stop` after it: the start stands first                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| S-014.3          | 15 to 17, 22 | A call inside `stop`. One that throws and one that waits: the next is still stopped. A late call gets `plugin.not_running`, also through a context from before the start and to a plugin without `stop`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| S-014.4          | 18 to 25     | Twenty slow ones, one of them without `stop`. A second stop, also while a plugin is starting, after a failed start and after an uncaught error. A stop during a `start` that is fulfilled, that throws, and that waits. An uncaught error while starting, running and stopping                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Errors           | 26 to 30     | An error with `detail`, alone, as a `cause`, and in an `AggregateError`. A chain of five errors. A message with a line that looks like a place. A thrown text, and `undefined`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| S-014.4, S-057.4 | 41 to 47     | One word in the message, name, `code`, another field, a cause and as the thrown value, while the app runs, stops and after a failed start. A made-up place: a file outside, one that is not there, a line and a column too far, and a real file with `?ana@example.com` behind its name. A secret of each kind in a message, in a cause, in a thrown text, in a place, and one that is cut. In development: the message only in the line, not in the log or an answer; without a mode, no line                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| S-014.4          | 48 to 54     | In a route, an action and a hook, on both databases: two helpers and a caller without the right, a `TypeError` of the app in a helper, an error that is caught later, and a caller who leaves. A clean second try after a collision is saved. A before hook that forgot its check: nothing is saved if the check fails in the hook, while the action runs, or in a first try that collided, also in a called action and for a plain `create`. With `optional: true`, the action is saved. An error of a `singleton` that a request made first stops the app. A try of a job with a helper: only this try fails. Another request at the same time is answered, the log names the request once or not at all, and no connection stays behind. An action with such an error before its end saves nothing. Still stopping: a throw in a `setTimeout`, and a rejected promise of a timer from `start`. `createApp` in another program, with a listener of its own and without one |
| Program          | 31 to 39     | A plugin that opens a port and is not ready in time: the port no longer answers. A plugin with nothing open stays alive until SIGTERM, then 0. One that left a timer: 0. `process.exit(0)` in a `start`, in a `stop` and while running: 1 each, with one problem. One plugin ends the process from a timer while another one starts: the report names the other one only as the one that was starting. A rejected promise that nobody handles: 1. A signal during a slow load: 0, and nothing about a plugin. An app that does not load: its problems on standard error, and 1                                                                                                                                                                                                                                                                                                                                                                                               |

## Changes

- 2026-12-24, rules 52 and 53: a promise that a before hook forgot counts for its action until that is saved, unless the hook is `optional`. In a trial, a hook whose check failed while nobody waited for it let the action through. The end of a request waits one turn too, because `rejectionHandled` comes only then.
- 2026-12-24, rules 48 to 54, and rule 23 with them: a rejected promise in a request no longer stops the app. In a trial, any member without a right could stop it for everybody, in routes and in actions, if two calls ran at once behind a function of the app.
- 2026-12-23, rule 1: the resolution alone decides whom a plugin needs. The old sentence could be read as if a plugin that also provides the capability did not have to wait for the provider that the app chose.
- 2026-12-23, rule 38: `AppRun` gets `endedFromOutside`. With only the promise `ended`, nothing could be reported while the process ends.
- 2026-12-23, by RFC 20: `runApp` waits for the database before the first `start`. A signal in that time first takes back the row of the process, for 1 second at most. While the app runs, a release that is too old asks for a stop. The database is closed after the last plugin has stopped, within the time that the stop has left.
- 2026-12-23, rule 44: it looks at the place too.
- 2026-12-23, rules 46 and 47, and rule 44 with them: in development, the window in which the app was started shows the message (S-014, "Limits").
- 2026-12-23, rules 41 to 45: once the app ran, a report shows no text of an error, because it can hold what a customer typed. A message with a secret is left out always (S-014).
- 2026-12-23, by RFC 30: in production, "is running" is an entry of the log, and so are the problems at the start and the stop.
- 2026-12-23, rule 38: whoever ends the process is not known. In a trial, the report blamed a good plugin for what the timer of another one did.
- 2026-12-23, rules 27 and 28: the report does not say that something was left out. It named no place where the rest can be seen, and came with many ordinary mistakes, because errors of Node.js have a `code`.
- 2026-12-23, by RFC 36: `server.stop_failed`, in rule 19.
- 2026-12-24, by RFC 54, rules 31 and 46: in development, the line that the app runs has its address and the time, and the message of an error is an event of the window.
- 2026-12-25, by RFC 59, rule 44: the secrets of a `singleton`.

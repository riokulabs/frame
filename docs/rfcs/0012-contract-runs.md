# RFC 12: Contract runs

Status: accepted

Stories: S-010.1 to S-010.4

Decisions used: FND-04, FND-08, FND-10, FND-17, EVO-01, TRU-13, CON-16, DEV-01

Decisions added or changed: none

## Summary

The package that declares a capability also says what every provider must do: its **promises**. A static file lists them, and a module holds one function for each. A **contract
run** checks one provider against them. Each promise runs in a process of its own with a provider that was loaded anew, so no promise disturbs another, and a provider that ends the process ends only that one.

`checkProvider` checks one plugin. `checkApp` checks each provider that an app uses.

## Example

The package `@example/notify` 1.1.0 declares `comm.notify`. Beside its `package.json` stands `capability.manifest.json`:

```json
{
  "format": 1,
  "capability": "comm.notify",
  "operations": { "send": "1.0.0" },
  "promises": { "accent": "1.0.0", "answer": "1.0.0", "repeat": "1.1.0" },
  "module": "./dist/promises.js"
}
```

```ts
import assert from "node:assert/strict";

export default {
  async accent(notify) {
    await notify.send({ to: "zoë@example.com", template: "test", key: "1" });
  },
  async answer(notify) {
    const { id } = await notify.send({ to: "ana@example.com", template: "test", key: "2" });
    assert.notEqual(id, "");
  },
  async repeat(notify) {
    const mail = { to: "ana@example.com", template: "test", key: "3" };
    assert.deepEqual(await notify.send(mail), await notify.send(mail));
  },
} satisfies Promises<"comm.notify">;
```

`await checkProvider(folder, { provider: "mail-b", capability: "comm.notify" })` gives, as text:

```
comm.notify: failed
  Provider: mail-b 3.0.1, which states 1.0.0
  Promises: @example/notify 1.1.0
  accent   broken
  answer   kept
  repeat   belongs to a later version, 1.1.0

error contract.broken_promise
  mail-b breaks the promise accent of comm.notify.
  Expected: no error
  Came: mail-b says: only ASCII is allowed
  Where: mail-b: services["comm.notify"]
  Fix: correct mail-b, or choose another provider.
```

## Rules

### Declaring promises

1. The package that declares a capability has the file `capability.manifest.json` beside its `package.json`. Its names are `format` (1), `capability`, `operations`, `promises` and
   `module`, and no others. It is read as RFC 9 rule 49 says, so a name that stands twice and more than 20 levels are refused.
2. `operations` names every operation of the capability, and `promises` every promise. Each has the version since which it holds: `x.y.z`, not above `base` (rule 13) of the version of the package.
3. The version of the package is the version at which the capability is declared.
4. A promise's name matches `^[a-z][a-z0-9-]*$` and has at most 40 characters.
5. `promises` and `module` may be absent together: then there are no promises. `module` is a path as in RFC 9 rule 22, and its file meets RFC 9 rule 28.
6. The default export of the module is a plain object with exactly the names in `promises`. Each is a function that takes the service and returns a promise.
7. A break of rules 1 to 6 gives `contract.invalid_promises`, which names the package that declares. So does a module that throws while it is loaded, imports a package that is not there, ends the process,
   or is not loaded within 10 seconds, measured from outside. No further promise runs then.

### Which promises count

8. Every run has a folder: the app's, or the one in which an author works on a plugin.
9. The package that declares the capability is looked for among those that the folder's `package.json` names under `dependencies`, `devDependencies`, `peerDependencies` or `optionalDependencies`, each
   found as in RFC 8 rule 10, and the folder's own package, unless that is the provider to be checked. A file in which `capability` cannot be read counts only when its package is named for the run. Otherwise it is passed over, and
   the report names its package under `passedOver`.
10. Who starts the run can name the package instead. It is found from the same folder. A name that is the `name` in the folder's own `package.json` always means the folder itself, here and for the
    provider in rule 15.
11. A copy that the provider brings never counts, and neither does a file of promises in the provider's own package, unless it is named.
12. Several packages that declare the capability give `contract.invalid_promises`, which names them. The fix is to name one for the run.
13. A promise since `S` applies to a provider that states `V` when `semver.satisfies(base(V), "^" + S)`, so a new major version writes its promises anew. An operation applies when `base(V)` is not below
    `S`: the file names only operations that are still there. `base(V)` is `V` without what follows a hyphen.
14. If `S` is higher than `base(V)`, the report says that it belongs to a later version. Otherwise, which only a promise can, it belongs to an earlier one. Neither
    changes the result.

### Before anything runs

15. `checkProvider` makes an app of the provider and of the plugins that are named for its needs. The provider is chosen for the capability, and the others for theirs. Its settings come from
    the file and the environment (RFC 10). There, the keys of plugins that are not in this app, and variables that start with the `APP__<KEY>__` of none of its plugins, are passed over.
16. `checkApp` takes the app of the folder. It checks the settled provider of each capability that a plugin needs. The others it lists as not needed.
17. The app is loaded without code first: `loadApp` with an empty `only`. Its problems are the result "failed", and no code of any plugin has run.
18. In `checkProvider`, a manifest without the capability gives `contract.not_provided` in place of rule 17.
19. No package that declares the capability, no promise that applies, or a `base(V)` above `base` of the declared version gives `contract.untested`, and no code runs for this capability. In the last case
    the problem names both versions.

### Running a promise

20. The promises that apply run one after another, in the order of the file, each in a new process that `testing` starts.
21. There, the whole app is loaded up to its settings, but only the code of the provider, and of the providers of its needs in turn, is loaded and started (RFC 11). Then the module with
    the promises is loaded. The resolution stays that of the whole app. RFC 9 rule 37 and RFC 8 rule 50 hold only for the plugins whose code is loaded. A call to another is rejected with
    `plugin.not_running`.
22. A promise gets an object with one method for each operation in `operations`. A method tells the run of the call, and then calls the provider's service. So the call counts even when it ends the process. If the service lacks it, the promise that the method gives is rejected.
23. An answer that is not plain data (RFC 8 rule 4) breaks the promise, whatever the promise does with it. So do `NaN` and an infinite number, which JSON does not have. So does an answer in which an object or a list stands that an earlier call of the same promise got as well, unless it is frozen with all its parts (RFC 8 rule 46). The promise gets a copy of the answer.
24. A promise is **broken** when it throws or is rejected, when rule 23 says so, when an error that nobody caught happens while it runs, when it has not ended after 10 seconds, or when
    the process ends while it runs.
25. Otherwise it is **untested** when it made no call, or ended while a call had no answer yet. Otherwise it is **kept**.
26. The 10 seconds are measured from outside, from the moment that the promise begins. After them the process is ended with SIGKILL.
27. After each promise the plugins are stopped (RFC 11). An answer that comes then counts for nothing.
28. A broken promise gives one `contract.broken_promise` and the next one runs.
29. A problem while loading or starting is reported with its own code, such as `plugin.load_failed` or `plugin.start_failed`. No further promise runs, and the one that was to run is not named as broken.
30. A process that ends by itself, or takes longer than 20 seconds for each plugin and 10 more, before its plugins are ready gives `plugin.load_failed`. After that and until the promise begins, rule 7 holds. One that does so after its promise ended,
    or takes longer than 45 seconds then, gives `plugin.stop_failed`. So does a problem while stopping, once for each plugin, and the next promise runs. A problem that
    equals an earlier one of the same capability is left out.
31. A promise that applies and never began is **not run**: after a problem of rules 7, 17, 18, 19 or 29. Otherwise an operation that applies and that no promise called is untested. With a promise that is
    not run, such an operation is not run either, and neither counts as untested. When `V` or the file of promises cannot be read, both lists are empty.

### The result

32. For one capability the result is **failed** with any problem other than `contract.untested`. Otherwise it is **untested** when rule 19 holds or a promise or an operation is untested. Otherwise it is **passed**.
33. Whatever is untested gives one `contract.untested` for the capability, which names each promise and operation. The problems of a capability stand in this order: those before anything runs, then for each
    promise its own and those after it, as they happened, then `contract.untested`. For an app, `problems` has those of rule 17 only. Capabilities are sorted by name, comparing with `<`.
34. For an app the result is failed when one capability is, or with problems of rule 17. Otherwise it is untested when one is, and otherwise passed, also when nothing was needed.
35. The report names the provider with its version and the version that it states, the package of the promises with its version, and the plugins that provided what the provider needs.
    For an app, it also says how the app stands to its lock file, from the load of rule 17 (RFC 15 rule 25). That changes no result. When it does not fit, `showReport` says so directly behind the result, with the text of each difference.
36. The report holds no time and no process number, so the same run gives the same report.
37. "Expected" and "came" are `expected` and `actual` of an `AssertionError`, as `util.inspect` shows them, and its message. For any other error they are "no error" and its text (RFC 9 rule 47). It stands
    behind `<provider> says:` when it is the very error that a call gave, and otherwise behind `<package of the promises> says:`. One that nobody caught stands behind "while <promise> ran:". For
    the other cases of rule 24 they say what happened.
38. Every text from a plugin, a promise or a manifest is shown as in RFC 9 rules 45 and 46.
39. What the processes print is no part of the report. Each line of it is given on, in the form of rule 38, behind `output of <provider>: `. By default it goes to standard error.
    A line of more than 16 KiB is given on in pieces of that size, so that output without a line break does not fill the memory. A message on the connection that is not the run's own is passed over.
40. A command that starts a run ends with exit code 0 for "passed" only.

### Where it lives

41. All of this is in a new package `testing`, which may import `contracts` and `kernel`, and for RFC 33 what its rule 51 says. It uses `semver`, as `kernel` does.

## Tables and types

No tables. In `contracts`:

```ts
export type Promises<N extends CapabilityName> = Record<string, (service: Client<Capabilities[N]>) => Promise<void>>;
```

In `kernel`, for `loadApp` (RFC 9 and 10) and for whoever calls a service from outside a plugin:

```ts
export interface LoadOptions {
  config?: AppConfig; // in place of the file, for rules 10 and 15
  only?: readonly string[]; // load the code of these plugins only, for rule 21
}
export function loadApp(appFolder: string, environment?: Environment, options?: LoadOptions): Promise<LoadOutcome>;
export function serviceOf<N extends CapabilityName>(app: LoadedApp, capability: N): Client<Capabilities[N]>;
```

`LoadOutcome` is the result that `loadApp` has in RFC 9. With `only`, every check before loading covers the whole app, a lock file that does not fit refuses nothing (RFC 15 rule 25), and `plugins` of the result has the plugins in `only`. `LoadedApp` then has `only` too, so everybody
sees that it is not whole. `runApp` (RFC 11) passes neither of the two.

In `testing`:

```ts
export type ContractCode =
  "contract.broken_promise" | "contract.untested" | "contract.not_provided" | "contract.invalid_promises";
export interface ContractProblem {
  code: ContractCode;
  plugins: string[];
  message: string;
  where: string[];
  fix: string;
}
export type Problem = ContractProblem | LoadProblem | ResolveProblem | RunProblem;
export type Result = "passed" | "failed" | "untested";
export interface CapabilityReport {
  capability: string;
  result: Result;
  provider: { plugin: string; version?: string; states?: string }; // no version: it was not found
  declaredBy?: { package: string; version: string };
  promises: { name: string; since: string; state: "kept" | "broken" | "untested" | "not run" | "later" | "earlier" }[];
  operations: { name: string; since: string; state: "called" | "untested" | "not run" | "later" }[];
  used: { capability: string; plugin: string }[];
  passedOver: string[]; // rule 9: packages, sorted by name
  problems: Problem[];
}
export interface AppReport {
  result: Result;
  capabilities: CapabilityReport[]; // sorted by name
  notNeeded: { capability: string; plugin: string }[];
  problems: Problem[]; // of rule 17
  lock: "fits" | "not compared" | LockProblem; // of rule 35, "not compared" with problems of rule 17
}
export interface RunOptions {
  onOutput?: (line: string) => void;
  milliseconds?: number; // of rule 26: 10_000
}
export function checkProvider(
  folder: string,
  what: { provider: string; capability: string; providers?: Record<string, string>; declaredBy?: string },
  options?: RunOptions,
): Promise<CapabilityReport>;
export function checkApp(
  folder: string,
  what?: { declaredBy?: Record<string, string> },
  options?: RunOptions,
): Promise<AppReport>;
export function showReport(report: CapabilityReport | AppReport): string;
```

## Errors

| Code                        | When            | `where`                                                                        | `fix`                                                                                         |
| --------------------------- | --------------- | ------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| `contract.broken_promise`   | Rule 28         | `<plugin>: services["<capability>"]`                                           | Correct the provider, or choose another                                                       |
| `contract.untested`         | Rules 19 and 33 | `<package>: capability.manifest.json`, or `<plugin>: provides["<capability>"]` | By reason: add the package that declares it, write the missing promise, or update the package |
| `contract.not_provided`     | Rule 18         | `<plugin>: provides`                                                           | Name a capability that it provides                                                            |
| `contract.invalid_promises` | Rules 7 and 12  | `<package>: capability.manifest.json`, or its module                           | Tell the author of that package. For rule 12: name one                                        |

The codes of RFC 8 to 11 come through unchanged.

## Security and tenancy

- **Who may do this:** whoever starts the run, with their own rights. No request reaches it.
- **It runs code** of the provider, of the providers that it needs, and of the package with the promises. A process of its own keeps faults apart. It is no protection from a plugin that means harm: that one can send a
  false message to the run, write files, or start a program that outlives it.
- **Outside systems:** a provider that sends real mail does so here as well. So promises use only addresses that belong to nobody, such as those of `example.com`.
- **Secrets:** the run has the provider's settings. A report can hold what the provider puts into an error or an answer. Look at it before you show it to others.
- **Workspaces:** there are none in a run. The first capability that stores data has to say in which one a promise works.
- **Repeat, two at once:** a run writes nothing itself. Two runs at the same time meet only where the provider does, such as at one port.
- **A crash or Ctrl+C:** the process of a promise ends when it loses its connection to the run. One that computes without a pause does not notice that. When the run is killed at such a moment, the process
  goes on and uses a processor until someone ends it. So whoever ends a run from outside, such as a build server, has to end the processes that it started as well.
- **The lock file (S-013)** refuses no check, so that a new provider can be checked before it is locked. So a check can run code that nobody has read yet: RFC 15 says under "Security and tenancy" what follows from that. The report of an app says when it differs.

## What we did not choose, and why

| Alternative                                             | Why not                                                                                                                                                                     |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| All promises in one process                             | Faster: about 50 ms less for each promise (tried on Node.js 26). But a provider that remembers mails gives another result in another order, and one that exits ends the run |
| Promises as ordinary tests of `node:test`               | Authors know them. But a test that makes no call passes, an older provider fails for a later promise, and nothing says which operations nobody looked at                    |
| The app names the package that declares each capability | No search. But it would be a line in the configuration that only a check reads, and one more that can be wrong                                                              |
| The operations are read from the types                  | Nobody would write them twice. But types are gone when the code runs, and the check would need the TypeScript compiler                                                      |
| Stopping at the first broken promise                    | One run for each fault                                                                                                                                                      |

## Left out

- The command that starts a run and shows the report.
- Comparing `operations` with the types. A name that is missing there is never reported as untested.
- Refusing to start an app because a provider was not checked, and noticing that a promise was removed without a new major version.
- Keeping a provider away from outside systems, and promises about stored data.

## How to test it

Small packages in a temporary folder, with a limit of 300 ms. Most rules need no process: which promises apply, the result, and the text of a report are functions of plain data.

| Criteria | Rules                  | Test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------- | ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S-010.1  | 1 to 12, 25, 31        | An older copy below the provider. Two packages that declare it. A name that stands twice in the file. A file that is not JSON in a package that nobody named. A promise without a call, and one that does not wait. No promises, and no package                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| S-010.2  | 15, 17 to 30, 35 to 39 | One provider for each fault: throws, answers with a function and hides that, waits, computes, ends the process while loading, in a call and after its promise. The same for the module of the promises, and one that imports a package that is not there: the provider is not named. A provider that fails to start: each promise is not run, and nothing is untested. The provider's own folder, without `exports`, and with promises of its own beside it: they count only when it is named. A setting of another plugin in the environment. An error of the promise itself. 100 MB without a line break. `process.send(null)`. A line that looks like a report. A provider that remembers, with both orders of promises |
| S-010.3  | 2, 3, 13, 14, 19       | Pairs of versions as plain data, also `0.3.0` with `0.3.5` and `0.4.0`, and `1.1.0-beta.1` as provider and as package. An operation since 1.0.0 at 2.0.0, called and not called                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| S-010.4  | 16, 17, 21, 34, 35     | The app of the example with each choice. One capability without promises. One that nobody needs. Two capabilities, so that one provider is left out while the other is checked. A plugin of the app that is no provider writes a file when it is loaded: there is none. The same app without a lock file, and with one that records another version of the provider: the same result, and the report and its text say so                                                                                                                                                                                                                                                                                                   |

## Changes

- 2026-12-23, by RFC 15: what a check does about the lock file.
- 2026-12-23, rule 23: an object that a provider gives twice breaks the promise (RFC 8 rule 46).
- 2026-12-23, by RFC 33: rule 41, what `testing` may import.

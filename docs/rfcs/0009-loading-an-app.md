# RFC 9: Loading an app

Status: accepted

Stories: S-011.1 to S-011.5

Decisions used: FND-05, FND-07, FND-10, FND-11, FND-17, FND-18, CON-16, DEV-01

Decisions added or changed: FND-21 ([ADR 1](../decisions/adr/0001-app-configuration-is-json.md))

## Summary

An app is loaded in four steps: read its configuration, resolve it (RFC 8), check the keys of its plugins, load their code. A step
begins only when the one before it has no problem, and each step reports all its problems at once. The result is a complete
app or a list of problems, never a part of an app.

The configuration is a JSON file. It is read and never run, for the same reason as schema files (RFC 1).

## Example

`app.config.json`, in the app's folder:

```json
{
  "$schema": "./node_modules/@scope/sdk/app.config.schema.json",
  "app": "helpdesk",
  "plugins": ["mail-a", "mail-b", "survey"],
  "providers": { "comm.notify": "mail-b" }
}
```

The manifest of `survey` says where its code is:

```json
{
  "format": 1,
  "framework": "^1.2",
  "key": "survey",
  "module": "./dist/index.js",
  "requires": { "comm.notify": "^1.0" }
}
```

`loadApp` gives the app, and `contextOf("survey").use("comm.notify")` reaches `mail-b`. With `provider` written for `providers`, no
plugin code has run, and the developer reads:

```
error app.invalid_config
  "provider" is no name in an app's configuration.
  Where: app.config.json: provider
  Fix: write "providers", or take it out.
```

## Rules

### Reading the configuration

1. The configuration is the file `app.config.json` in the app's folder.
2. It is read as text and never run (FND-21).
3. A file that is absent, is no ordinary file, has more than 1 MiB, cannot be opened, is not UTF-8 or is not JSON gives `app.config_not_loaded`. The error names the full path and the reason. A link to an ordinary file is taken, because some systems put the configuration there as a link. One byte order mark at the start is
   passed over.
4. For text that is not JSON, the error also names the line and the column of the first character with which it cannot be JSON any more. Both count from 1, in Unicode
   characters. It shows nothing of the text, so the message of `JSON.parse` is not passed on.
5. The file holds an object. Its names are `app`, `plugins`, `providers`, `settings` (RFC 10), `mayWrite` (RFC 14), `mayUse` (RFC 22), `mayHold` (RFC 13), `mayOpen` (RFC 59), `mayHear` and `schedules` (RFC 43) and `$schema`, and no others.
6. `app` and `plugins` are required.
7. `app` is a text of 1 to 100 Unicode characters.
8. `plugins` is a list of package names. It may be empty.
9. `providers` is an object whose values are package names.
10. `$schema` is a text and has no effect.
11. A package name has at most 214 characters and matches `^(@[a-z0-9~-][a-z0-9._~-]*/)?[a-z0-9~-][a-z0-9._~-]*$`. The name of a module that Node.js
    brings itself is none (`isBuiltin` of `node:module`).
12. No name in `providers` is `__proto__`, `constructor` or `prototype`.
13. No name stands twice in one object. Names are compared after escapes such as `\u0061` are read.
14. A break of rules 5 to 13 gives `app.invalid_config`. Each name gives one problem at most: that it stands more than once, else that rule 5 or 12 refuses it, else what is wrong with its value. Each entry of
    `plugins` gives one at most. Nothing is checked inside what is wrong.
15. One run reports all of them: first the absent names, `app` before `plugins`, then the others in the order of the text.
16. An unknown name that differs from a known one by one or two letters gets that one as a suggestion, unless the known one is there already.
17. The error names the place and what is expected there. A place is the name in the outer object, then `["<name>"]` for a name in an object and `[<n>]` for an entry of a list, counted from 0:
    `plugins[2]` is the third. It never shows a value, which may hold a token.
18. Lists and objects lie at most 20 levels inside each other. A file with more, and one that holds no object, gives one `app.invalid_config` for the file and nothing else.

### Checking the keys

19. After resolving, each enabled plugin needs a `key` in its manifest: a text that matches `^[a-z][a-z0-9-]*$`, with at most 64 characters. Otherwise it gets `plugin.invalid_manifest`.
20. The keys `sys`, `core` and `app` give the same: they belong to the framework and to the app itself.
21. A key that rules 19 and 20 accept and that several enabled plugins have gives one `plugin.duplicate_key`, which names all of them.
22. The manifest names the plugin's code under `module`: `./`, then names joined by `/`. Each name has only letters from a to z in both sizes, digits, `.`, `_`, `-`, `+` and `@`, and is neither `.` nor
    `..`. The last one ends in `.js`, `.mjs` or `.ts`. Anything else gives `plugin.invalid_manifest`.
23. One run reports all problems of rules 19 to 22. With one of them, no code of a plugin has run.

### Loading the code

24. The code is loaded from the folder in which the manifest was read, by the path in `module`. Neither `exports` nor another installed copy counts.
25. Everything else that a plugin brings, such as its schema files, is read from the same folder. The result names it.
26. The code of each enabled plugin is loaded, also of one that provides something and was not chosen. No other plugin's code is loaded.
27. Plugins are loaded one after another, in the order of their package names, comparing with `<`.
28. Before a file is loaded, it is looked at. The first of these that applies gives `plugin.load_failed`, and the file is not run:
    1. There is no such file.
    2. With all links followed, it lies outside the plugin's folder, with all links followed.
    3. It ends in `.ts` and lies below `node_modules`, where Node.js refuses it. The fix says that the author has to publish JavaScript. A plugin inside the app's own folders may be TypeScript.
    4. It is no ES module (FND-17): it does not end in `.mjs`, and the `package.json` that `findPackageJSON` gives for it does not hold `"type": "module"`.
29. A plugin has 10 seconds. One that needs longer gives `plugin.load_failed`, also when it finished in the end.
30. After a problem, the next plugin is still loaded, so that one run names every plugin that fails.
31. The code gives its plugin as the default export: a plain object, as in RFC 8 rule 50. Its `services`, if there, is a plain object too.
32. An error while loading, such as a package that the code imports and that is not installed, gives `plugin.load_failed` with the text of that error. So does another default export.
33. An exception that nobody caught, or a rejected promise that nobody handles, gives `plugin.load_failed` for the plugin that is being loaded. It counts until the event loop has turned once after the
    loading (`setImmediate`).
34. If a plugin ends the process while it is loaded, its `plugin.load_failed` is written to standard error, and the exit code is 1, whatever the plugin gave.

### Comparing code and manifest

35. `key`, `provides` and `requires` of the code equal those of the manifest: the same names with the same values. A `provides` or `requires` that is absent equals an
    empty one. A difference gives `plugin.manifest_mismatch`.
36. A capability in `services` that the manifest does not provide gives `plugin.manifest_mismatch`.
37. A capability that the manifest provides and for which `services` has no usable service (RFC 8 rule 50) gives `plugin.manifest_mismatch`, whether or not the plugin was chosen for it.
38. A field of the code other than `key`, `provides`, `requires`, `services`, `start` and `stop` gives `plugin.manifest_mismatch`. It would otherwise have no effect, and nobody would
    hear of it.
39. So does a field of the manifest other than `format`, `framework` (rule 52), `key`, `module`, `provides`, `requires`, `schema` (RFC 13), `settings` (RFC 10) and `logs` (RFC 30). A field that both have and neither may have gives one problem.
40. One run reports all problems of rules 28 to 39.

### The result

41. The order of `plugins` changes neither what is resolved nor the order of loading. It shows only in `config`, which holds the list as it was written, and in places such as `plugins[2]`.
42. The problems of rules 19 to 39 are sorted by the plugin's package name, then by rule, then by the name inside the field, comparing with `<`. A `plugin.duplicate_key` stands at the first of its plugins.
43. With any problem there is no app.
44. Whoever asked for the app then ends the process, because code that was loaded may still be running.
45. Every text from the configuration, a manifest, a plugin's code or its error is shown as in RFC 8 rules 38 to 40.
46. The text of a plugin's own error stands behind `<plugin> says:`, so nobody takes it for ours.
47. The text of an error is its `message`, without the name of its class. A thrown value that is no error is shown as `String` gives it. If reading either throws, the text is "an error that cannot be
    shown".
48. No text of a problem may go into a reply to a request.

### For which versions of the framework a plugin is made

52. A manifest has `framework`, a range of versions such as `"^1.2"`. Without it, the plugin gets `plugin.invalid_manifest`. So does a text of more than 100 characters, one that `semver` does not read as a range, and a range that never ends, which is one that `9999.0.0` fits, such as `*` or `>=1`: nobody can promise that. So does one that fits a version and leaves out a later repair of it, such as `1.2.3`, `1.2.x || 1.4.3` or `>=1.2.0 <1.4.3`: in the form that `semver` makes of it, each part between `||` has at least one upper end, and each upper end is `<` and a version whose last number is 0. Their order does not matter: `<1.4.0 >=1.2.0` is allowed. Otherwise one plugin could keep an app from closing a security hole.
53. The version of the framework is that of the package `sdk`. It fits if `semver.satisfies` says so. A version before a release, such as `1.2.0-beta.1`, counts as `1.2.0`.
54. A plugin that does not fit gets `plugin.wrong_framework`. The error names the plugin, its range and the version that is there.
55. This is looked at first, before `format` and before every other rule about a manifest. A plugin with this problem gets no other one, and nothing is resolved, because a newer plugin may have entries that this version does not know.
56. All plugins that do not fit are named in one run, and no code of any plugin has run.
57. `create` for a plugin, and each example in the documentation, writes the range `^` with the version that made it, and below 0.1.0 `~`, because `^0.0.1` leaves out repair versions. Below 1.0 the range is a narrow one: `^0.4.0` fits `0.4.x` alone. This is meant, because there each second number may break something. The plugins of this repository get their range raised in the change that raises the version.

### Where it lives

49. The types are in `contracts`, and so are the reader of JSON for rules 3, 4, 13 and 18, and the function of rule 45: `schema` needs both as well.
50. `readConfig`, `checkKeys`, `loadPlugins` and `loadApp` are in `kernel`.
51. `loadPlugins` takes the limit of rule 29 as its last argument, for tests. `loadApp` and the configuration offer no way to change it.

## Tables and types

No tables. In `contracts`:

```ts
export interface AppConfig extends AppPlugins {
  app: string;
}
// RFC 8, each with the fields that this RFC adds:
export interface PluginManifest {
  format: 1;
  key: string;
  module: string;
  provides?: Record<string, unknown>;
  requires?: Record<string, unknown>;
}
export interface PluginCode {
  key: string;
  provides?: Record<string, string>;
  requires?: Record<string, string>;
  services?: { [N in CapabilityName]?: Service<Capabilities[N]> };
}

export type LoadCode =
  | "app.config_not_loaded"
  | "app.invalid_config"
  | "plugin.duplicate_key"
  | "plugin.invalid_manifest"
  | "plugin.load_failed"
  | "plugin.manifest_mismatch";
export interface LoadProblem {
  code: LoadCode;
  plugins: string[]; // package names, none for the configuration
  message: string;
  where: string[];
  fix: string;
}
export interface LoadedApp {
  config: AppConfig;
  resolution: Resolution;
  plugins: { name: string; key: string; folder: string }[];
  contextOf(plugin: string): PluginContext;
}
```

In `kernel`:

```ts
export function loadApp(
  appFolder: string,
): Promise<{ ok: true; app: LoadedApp } | { ok: false; problems: (LoadProblem | ResolveProblem)[] }>;
```

```ts
export function loadPlugins(
  plugins: readonly { name: string; folder: string; manifest: PluginManifest }[],
  milliseconds?: number, // 10_000
): Promise<{ ok: true; code: ReadonlyMap<string, PluginCode> } | { ok: false; problems: LoadProblem[] }>;
```

`readManifests` gives the folder of each manifest with its content (RFC 8 rule 11).

## Errors

| Code                       | When                      | `where`                                                                    | `fix`                                                                                                                                                                                                                                                                              |
| -------------------------- | ------------------------- | -------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app.config_not_loaded`    | Rules 3 and 4             | The full path of `app.config.json`, with line and column if it is not JSON | Create the file, start in the app's folder, or repair it at that place                                                                                                                                                                                                             |
| `app.invalid_config`       | Rules 14 and 18           | `app.config.json: <place>`, or only the file                               | What is expected there, or the suggestion                                                                                                                                                                                                                                          |
| `plugin.invalid_manifest`  | Rules 19, 20 and 22       | `<plugin>: key` or `<plugin>: module`                                      | Tell the plugin's author                                                                                                                                                                                                                                                           |
| `plugin.wrong_framework`   | Rules 53 to 56            | `<plugin>: framework`                                                      | Is the range newer than the framework: update the framework, or take an older version of the plugin. Is it older: look for a newer version of the plugin                                                                                                                           |
| `plugin.duplicate_key`     | Rule 21                   | `<plugin>: key`, for each                                                  | Disable all but one                                                                                                                                                                                                                                                                |
| `plugin.load_failed`       | Rules 28, 29 and 31 to 34 | `<plugin>: <path of its module>`                                           | By reason: file missing, outside its folder, TypeScript only, no ES module, not finished in time, no plugin in it, process ended, or its own error. It says what to do if the plugin is yours, and otherwise to tell its author                                                    |
| `plugin.manifest_mismatch` | Rules 35 to 39            | `<plugin>: <field>`, with the name inside it                               | If the plugin is yours, write in the manifest what the code has, or the other way round. Otherwise tell its author. Both values are shown. For rule 37: the service is missing or no plain object with methods. For rule 39: this version of the framework does not know the field |

The codes of RFC 8 come from resolving, unchanged.

## Security and tenancy

- **Who may do this:** whoever can change the app's files, with the rights of whoever starts it. No request reaches it.
- **A stranger's app:** reading and resolving it runs no code at all. Loading it runs the code of its plugins.
- **Plugins are trusted code** (FND-05). Once loaded, one can do all that the process can, and change what others use. One plugin can also load another itself,
  which FND-17 forbids to authors and nothing here prevents.
- **An error that comes later,** from a timer that a plugin set while loading, is not covered by rule 33. Whoever runs the app has to catch it.
- **The 10 seconds do not stop code** that never pauses: nothing else in the process runs then, this limit included.
- **Secrets:** no value of the configuration is shown. A plugin's own error may hold one, so it is marked, and stays with whoever starts the app.
- **Changed code:** nobody notices that a plugin's code changed after its manifest was read, until there is a lock file.
- **Repeat, retry, two at once:** each process loads its app once. Loading writes nothing, so a crash halfway leaves nothing behind.

## What we did not choose, and why

| Alternative                             | Why not                                                                                                                                                                                                                    |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app.config.ts`                         | It is what developers know, with comments and types. But reading it runs it: a stranger's app, a plugin loaded before the checks, a wait without an end, a password in an error. Each needs a guard, and one case has none |
| Finding the code through `exports`      | Node.js offers this only from the place of the caller or with the rules of `require`. Tried: a package with only an `import` entry is not found, and with two copies the wrong one can be taken                            |
| Loading all plugins at the same time    | Faster when files are slow to read. But one plugin that computes for 11 seconds makes the others look late as well                                                                                                         |
| Stopping at the first plugin that fails | One run for each fault                                                                                                                                                                                                     |
| CommonJS as well                        | Node.js loads it. But then there are two forms of a module and two copies of one package, which FND-17 rules out                                                                                                           |
| Letting unknown fields pass             | A plugin with a hook would load in a version without hooks, and its hook would never run                                                                                                                                   |

## Left out

- The prefix of events. Until it is designed, its name is unknown (rule 5). Settings, secrets and values from outside are in RFC 10.
- The lock file. What `start` and `stop` do, their order, and when an app is ready is in RFC 11.
- The JSON Schema file that `$schema` names, with which an editor completes the configuration.
- How a plugin's manifest is built from its code. Until then it is written by hand, and rule 35 finds a mistake.
- Loading again after a change. The process starts anew.

## How to test it

Small packages in a temporary folder. Each writes a file when it is loaded, so a test sees whether its code ran.

| Criteria | Rules              | Test                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------- | ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S-011.1  | 1 to 18            | One file for each kind of mistake, one with several, and the whole list of problems in order. `__proto__` in `providers`. A name twice and three times, once with an escape, and once with a wrong value as well. A byte order mark. 21 levels, and 200,000. A file with program code, which would write a file. A token in a plugin's name, and in a file that is not JSON: it stands in no text of the result |
| S-011.2  | 19 to 27           | For a wrong configuration, an app that does not resolve, a bad key and a bad `module`: no file was written. Two plugins with the key `app`. Two copies of `mail-a`, also with one in the folder above the app: the one whose manifest was read. A path with `..`, with `%2e%2e` and with a backslash                                                                                                            |
| S-011.3  | 28 to 34, 40 to 44 | The limit is 50 ms. A link to a folder outside. CommonJS, which would write a file. A missing file, and a missing package that the code imports. One that never finishes, one that computes too long, and the next one: only the first two are named. A promise that fails and nobody waits for. `process.exit(0)`, in a process of its own                                                                     |
| S-011.4  | 35 to 39           | Each field different, only in the code, only in the manifest. `hooks` in one and in both. A service that is `null`, and an instance of a class, chosen and not chosen                                                                                                                                                                                                                                           |
| S-011.5  | 17, 45 to 48       | A name in the configuration, a key, a service name and an error, each with a line break, an escape character and U+200B. `throw null`, `throw "x"`, and an object whose `message` throws                                                                                                                                                                                                                        |

A test with 50 plugins has to show how long an app takes to load (Q-FND-6). It is no part of `check`.

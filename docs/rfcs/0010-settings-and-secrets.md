# RFC 10: Settings and secrets

Status: accepted

Stories: S-012.1 to S-012.5

Decisions used: FND-05, FND-07, FND-10, FND-21, CON-16, DEV-01

Decisions added or changed: none

## Summary

A plugin states its settings in its manifest. An app gives values in three places: its configuration, one file on the computer, and the environment. All of them are
checked after the app is resolved and before any plugin code is loaded. A secret is never a value: the app holds a reference, and the
plugin gets an object that does not print what it holds.

This adds one step to loading an app (RFC 9), between "check the keys" and "load the code".

## Example

The manifest of `mail-a` states what it takes:

```json
"settings": {
  "type": "object",
  "additionalProperties": false,
  "properties": {
    "host": { "type": "string" },
    "port": { "type": "integer", "minimum": 1, "maximum": 65535, "default": 587 },
    "password": { "type": "string", "secret": true }
  },
  "required": ["host", "password"]
}
```

`app.config.json` gives what is the same everywhere:

```json
"settings": {
  "mail-a": { "host": "smtp.example.com", "password": "env:SMTP_PASSWORD" },
  "survey": { "delayHours": 2 }
}
```

One computer uses another port, with `APP__MAIL_A__PORT=2525`. The code of `mail-a` reads:

```ts
const port = ctx.settings.get<number>("port"); // 2525
const password = ctx.settings.get<Secret>("password");
connect(port, password.reveal());
console.log(ctx.settings); // { host: 'smtp.example.com', port: 2525, password: '[secret]' }
```

With `delayHour` written for `delayHours`, no plugin code runs, and the developer reads:

```
error settings.unknown
  survey has no setting "delayHour".
  Where: app.config.json: settings["survey"]["delayHour"]
  Fix: write "delayHours", or take it out.
```

## Rules

### What a plugin states

1. The manifest may have `settings`. In RFC 9, rule 39 gets this name. Without it, the plugin takes none.
2. `settings` is an object with `type` (`"object"`) and `properties`. It may have `required` and `additionalProperties` (`false`), and nothing else.
3. `properties` names each setting and says what it takes.
4. A setting's name matches `^[a-z][a-zA-Z0-9]*$` and has at most 40 characters. It is no name that every JavaScript object has, such as `constructor`.
5. `required` is a list of names from `properties`, none twice.
6. A setting has a `type`. It may have `description`, a text, `onlyInConfig` (rule 52), and the other words of its line in this table:

   | `type`              | May have                                                                                                    |
   | ------------------- | ----------------------------------------------------------------------------------------------------------- |
   | `string`            | `default`, `minLength`, `maxLength`, and `enum`: a list of at least one text, none twice                    |
   | `string`, a secret  | `secret`, which is `true`                                                                                   |
   | `number`, `integer` | `default`, `minimum`, `maximum`                                                                             |
   | `boolean`           | `default`                                                                                                   |
   | `array`             | Needs `items`: a setting of another line, without `default` and `secret`. `default`, `minItems`, `maxItems` |

7. Lengths and counts are whole numbers from 0. `minimum` and `maximum` are finite numbers, for an `integer` whole and in the safe range. A smallest value is not above the largest;
   the place of that mistake is the largest: `maximum`, `maxLength` or `maxItems`.
8. A default is a valid value of its setting (rules 19 to 23).
9. No text of a `default` or an `enum` starts with `env:` or `file:`.
10. Each break of rules 2 to 9 gives one `plugin.invalid_manifest`. The values for that plugin are then not checked. The place of an absent
    name is the one that it would have.

### Where values come from

11. `app.config.json` may have `settings`: an object with the keys of plugins, each with an object of its settings. In RFC 9, rule 5 gets this name. If `settings` itself is no object, or a name stands twice in it, that is
    `app.invalid_config`. All else inside it is checked here.
12. The file on the computer is named by the environment variable `APP_SETTINGS_FILE`, with its full path. It holds JSON of the form that `settings` has. Without the variable
    there is none.
13. A file that is named and cannot be used gives `settings.file_not_loaded`: a path that is not full, content that is no object, or a break of rules 3, 4, 13 or 18 of RFC 9. It is
    read as rule 29 says, with up to 1 MiB. `.env` (RFC 26 rule 47) gives this code too, with its path, if it cannot be read. So does a line in it that begins with `APP__` and names no setting, such as one without `=`: with the number of the line, and never its text.
14. In the environment, a setting is `APP__<KEY>__<NAME>`. In the key, letters become capitals and each hyphen becomes `_`. In the name, each capital gets a `_` before it, and
    then all letters become capitals. So `delayHours` of `survey` is `APP__SURVEY__DELAY_HOURS`. No two settings get the same name.
15. The plugin gets the value from the first of these that has one: environment, file, configuration, default. A value is taken whole, also a list. For a command and at the start (RFC 26 rule 47), what `.env` in the folder of the app says counts as environment where the environment itself has nothing.
16. Every value is checked, also one that another place overrides.
17. What a place names and no plugin of the app states gives `settings.unknown`: a key, a setting, or a variable that starts with `APP__`. Names are looked up as RFC 8 rule 49 says.
18. A name that differs from a known one by one or two letters gets that one as a suggestion, unless that one is given in the same place already. The closest one counts, and of equally close
    ones the first, comparing with `<`. Letters added, taken away or replaced are counted. In the environment, whole names of variables are compared.

### Checking a value

19. A `string` is a text, with the length that is stated, counted in Unicode characters, and one of `enum` if that is there.
20. A `number` is finite. An `integer` is also whole and in the safe range of JavaScript. Both keep to `minimum` and `maximum`.
21. A `boolean` is `true` or `false`.
22. An `array` is a list in which each item is valid, with as many items as is stated.
23. A `string` that is not secret, also in a list, does not start with `env:` or `file:`.
24. In the environment, a `string` is the text as it is. A `boolean` is `true` or `false`. A number is written as in JSON, with nothing before or after it, no space and no line break, and an `integer` without a point or exponent. An `array` is JSON, such as
    `["a","b"]`.
25. An empty variable is not valid, whatever the type. An empty text can be given in the other places.
26. A value that breaks rules 19 to 25 or 27, and a plugin's part that is not an object, gives `settings.invalid_value`. A required setting without a value and without a default gives
    `settings.missing`, but not while rule 13 reports a problem.

### Secrets

27. The value of a secret is a reference: `env:` with a name that matches `^[A-Za-z_][A-Za-z0-9_]*$`, or `file:` with a full path.
28. Only the reference that wins by rule 15 is followed. All are followed at the same time. While rule 13 reports a problem, none is: the file might have named another one.
29. A file has 10 seconds and at most 64 KiB. It is opened without waiting (`O_NONBLOCK`), because a read that never ends keeps the process from ending.
    A pipe is read until its writer closes it. As long as nothing has come from it, an empty read means that nobody writes yet, and `EAGAIN` always means that the writer has more to come. In both
    cases the 10 seconds go on.
30. One byte order mark at the start of a file and one line break at its end, `\n` or `\r\n`, are taken off. The rest is the secret. A variable is taken as it is.
31. A secret that is absent, empty, too large, not UTF-8, cannot be read, or is not read in time gives `settings.secret_missing` with that reason.
32. The plugin gets a `Secret`. `reveal()` gives the text. As a text, as JSON and printed by Node.js it is `[secret]`. The text can be reached in no other way: it
    stands in no property, but in a `#private` field. So `console.dir`, a failed `assert`, a copy with `...` and `structuredClone` do not show it either.

### What a plugin gets

33. A context holds `settings` beside `use` (RFC 8 rule 44, changed). It holds the settings of its own plugin and no others. A plugin that states none, or that the resolution does not know, gets
    `settings` too, in which rule 35 refuses every name.
34. `settings.get(name)` gives the value, or `undefined` for a setting that has none.
35. For a name that the plugin does not state, it throws `plugin.undeclared_setting`.
36. `settings` as JSON, and printed by Node.js, shows each setting that has a value, and `[secret]` for a secret.
37. The values that the operator gives, lists too, are frozen and do not change while the app runs. Rules 45 to 51 say what holds for a workspace.

### The mark

38. `settingsMark` is the first 12 hexadecimal digits of the SHA-256 of a JSON text without spaces: the list of `[key, name, value]` for each setting that has a value, sorted by key, then name, comparing
    with `<`.
39. For a secret, the value in that list is `true`. So neither the secret nor its place counts.

### Reporting

40. One run reports all problems of rules 10, 13, 17, 26 and 31. With any of them, no plugin code has run. First come those of the manifests, by the plugin's package name. Within one manifest,
    they are sorted by their place as it is written in `where`. Then come the file, the configuration's values and the file's values, each by key and then name, and the environment's by the name of
    the variable; inside one value by the place. Then come missing settings and secrets, by key and name. All comparing with `<`, and at the same place by the number of the rule.
41. Each name and each value gives one problem at most: that it is unknown, or else what is wrong with it. In a manifest, that holds for each place in `settings`. Nothing is checked inside what is
    wrong.
42. `plugins` of a problem names the plugin whose key the place has, by its package name. For a variable that is the one whose `APP__<KEY>__` it starts with, and of several the longest. It is
    empty for the file as a whole, for an unknown key, and for a variable that starts with none. No text of a problem holds a value. A reference that rule 27 accepts is shown.
43. All other texts from outside are shown as in RFC 9 rule 45. A place inside an object is written as in RFC 9 rule 17.
44. The types are in `contracts`. `readSettings` is in `kernel`. It takes the 10 seconds of rule 29 as its last argument, for tests. `loadApp` offers no way to change them.

### Values of a workspace

45. A context belongs to one run: a request, a job or an event. It knows the workspace of that run, or that there is none, such as in `start` and `stop` of a plugin. Each call through `ctx.use` gives the provider a context of its own. Once the run or the call is over, each use of its context throws a `TypeError`. The context of `start` is over when the plugin has stopped.
46. `ctx.use` hands on this workspace to the context that the provider gets, and still nothing else of the caller (RFC 8 rule 43). So `mail-a` sends with the settings of the workspace for which it was called.
47. `settings.get` gives the value that counts for this workspace by S-046.2. The name and form of the call stay as in rule 34. If the setting is required and nothing counts for this workspace, it throws `settings.not_set_up`, which names the plugin and the setting (S-046.1).
48. The first `get` of a context takes all values of the plugin at one moment, and they hold for this context. So an address never stands beside the password of another account. A change counts for each context whose first `get` comes later, on every server and without a new start. A job that sends 500 mails through `mail-a` makes 500 calls, so the next mail has it.
    A secret is looked at again with each `get`:
    - If it was stopped or deleted since, `get` throws `settings.not_set_up`.
    - If it has another value since, or its account was given up, `get` throws `settings.changed`. A new context has the new values.

    A plugin asks for a secret right before it uses it, and keeps it nowhere.
49. In a context without a workspace, unless rule 51 holds, `get` throws `plugin.no_workspace` for a setting that its plugin opens to workspaces. Otherwise a plugin that keeps the context of its `start` would use the operator's value for every customer, and nobody would notice. All other settings can be read there.
50. The mark of rule 38 counts only values of the operator.
51. The core can start a run for the operator, such as for a mail with which one can sign in (S-048.2). In its contexts, also those of the providers that it calls, `get` gives the operator's value, or else the default, whether or not the operator shares it. Nothing that a workspace set counts there, and rule 47 holds for a required setting without a value. No plugin can start such a run, or turn its own into one.
52. A setting with `"onlyInConfig": true` gets its value from `app.config.json` or its default. A value from the environment or from the file gives `settings.invalid_value` at its place there, with the fix to move it. `check` reads only `app.config.json`, so it would not see such a value. `false`, any other value, or `onlyInConfig` beside a secret breaks rule 6.

## Tables and types

No tables. In `contracts`:

```ts
export type SettingValue = string | number | boolean | readonly (string | number | boolean)[] | Secret;
export interface Secret {
  reveal(): string;
}
export interface Settings {
  get<T extends SettingValue | undefined = SettingValue | undefined>(name: string): T; // T is the author's word, not checked
}
// RFC 8 and 9, each with the fields that this RFC adds:
export interface PluginContext {
  settings: Settings;
}
export interface PluginManifest {
  settings?: unknown;
}
export interface AppConfig {
  settings?: Record<string, unknown>;
}
export interface LoadedApp {
  settingsMark: string;
}
export type SettingsCode =
  // added to the codes of LoadProblem
  | "settings.file_not_loaded"
  | "settings.unknown"
  | "settings.invalid_value"
  | "settings.missing"
  | "settings.secret_missing";
```

`PluginError` also gets the codes `plugin.undeclared_setting`, `plugin.no_workspace`, `settings.not_set_up` and `settings.changed`. In `kernel`:

```ts
export type Environment = Readonly<Record<string, string | undefined>>;
export function readSettings(
  config: AppConfig,
  manifests: ReadonlyMap<string, PluginManifest>,
  environment: Environment,
  milliseconds?: number, // 10_000
): Promise<
  { ok: true; settings: ReadonlyMap<string, Settings>; mark: string } | { ok: false; problems: LoadProblem[] }
>;
```

Both maps have the package names as keys, as in RFC 8, and `settings` has every plugin of `manifests`. `connect` (RFC 8) takes these settings as its third argument. `loadApp` (RFC 9) takes the environment as its second, by default `process.env`.

## Errors

| Code                        | When    | `where`                                          | `fix`                                                                                                           |
| --------------------------- | ------- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------- |
| `plugin.invalid_manifest`   | Rule 10 | `<plugin>: settings`, with the place inside it   | Tell the plugin's author                                                                                        |
| `settings.file_not_loaded`  | Rule 13 | The path, with line and column if it is not JSON | Create or repair the file, or take the variable away                                                            |
| `settings.unknown`          | Rule 17 | The place of the value                           | The suggestion, or take it out                                                                                  |
| `settings.invalid_value`    | Rule 26 | The place of the value                           | What is allowed. For a secret: write a reference. For rule 23: it is no secret                                  |
| `settings.missing`          | Rule 26 | `app.config.json: settings["<key>"]["<name>"]`   | Set it there, or in its variable, which is named                                                                |
| `settings.secret_missing`   | Rule 31 | The place of the reference                       | By reason. It names the reference                                                                               |
| `plugin.undeclared_setting` | Rule 35 | Not a file: the call                             | Add the name to `properties` in `settings` of the manifest, or correct it. The names that stand there are shown |
| `plugin.no_workspace`       | Rule 49 | Not a file: the call                             | Read it with the context of the request, job or event                                                           |
| `settings.not_set_up`       | Rule 47 | Not a file: the call                             | Set it for this workspace                                                                                       |
| `settings.changed`          | Rule 48 | Not a file: the call                             | Try again, with a new request or job                                                                            |

The place of a value is `app.config.json: settings["<key>"]["<name>"]`, `<path of the file>: ["<key>"]["<name>"]` or `environment: <variable>`.

## Security and tenancy

- **Who may do this:** whoever can change the app's files, the file on the computer or the environment. No request reaches it.
- **It stops mistakes, not attacks** (FND-05). A plugin can read the whole environment, and can put a revealed secret into its own error or log.
- **A secret typed into the wrong place:** without `env:` or `file:` it is refused and not shown. `env:` followed by the secret itself is shown as a name, if it is written like one.
- **A secret inside an ordinary setting,** such as `smtp://app:<password>@mail`, is not noticed. The guide for authors says: an address that can hold a password is a secret setting.
- **Another package with the same key** gets the settings of the one before, also its secrets, because `settings` goes by the key. Whoever replaces a plugin gives it a new password.
- **The mark** is no secret, but someone who sees it can try out settings that have few possible values. The design that shows it decides who sees it.
- **A network drive that hangs** can still keep the process from ending: the system then does not return from opening the file.
- **Workspaces:** the operator's values belong to the app. A setting that its plugin opens can have another value in each workspace, and rules 45 to 51 keep these apart. A plugin that puts such a value into a variable of its own can still mix them up (FND-05).
- **Repeat, retry, two at once, a crash:** reading changes nothing. A process that starts later can see newer values. The mark shows that, except for secrets.

## What we did not choose, and why

| Alternative                                   | Why not                                                                                                                                                             |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| All of JSON Schema, with a library            | Plugins could say more, such as "either this or that". But then each error text and each value in the environment comes from rules that we do not control           |
| `ctx.settings.port`, as RFC 5 shows it        | Shorter. But a name that is not stated gives `undefined`, and an object that throws instead also throws when it is printed or awaited. The example in RFC 5 changes |
| An empty variable counts as not set           | Some files for containers pass on empty variables. But a password or address that was lost on the way would then silently become the default                        |
| Lists with commas in the environment          | Easier to write, until a text holds a comma                                                                                                                         |
| Names without `APP__`                         | Shorter. But then nobody can tell a misspelled setting from a variable of another program                                                                           |
| The file at a fixed place in the app's folder | One variable less. But then it is easily saved with the app, and a computer that lacks it says nothing                                                              |
| The place of a secret counts in the mark      | It shows a wrong reference. But a server that gets the same password from a file would look different                                                               |

## Left out

- Changing a secret while the app runs, and other stores than the environment and files.
- The lock file. Once there is one, an app is compared with it before its settings are checked.
- Settings of the framework itself, and the output that shows the mark.
- Types for `get` made from the manifest. They come with building a manifest from code. Until then `settings` in a plugin's code gives `plugin.manifest_mismatch` (RFC 9 rule 38).

## How to test it

Most tests call `readSettings` with plain objects. Files and pipes are in a temporary folder.

| Criteria | Rules             | Test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S-012.1  | 1 to 10, 19 to 26 | Each line of rule 6 with a value at the edge and one beyond. `1e999`, `2.0`, 2 to the power of 53. All mistakes in one run. A default that breaks each rule. `minimum` as a text, a smallest value above the largest, and `properties` absent. A plugin whose key is not its package name                                                                                                                                                                                                                                                                                                                                                                  |
| S-012.2  | 11 to 18, 24, 25  | One setting in all four places, taken away one by one. `" 5"` and `"5\n"` for a number. `post` beside `host` and `port`, and `hots` beside `host`. A broken file whose reference would have replaced one that is absent. A list in two. `APP__PLUGINS`, `APP__PROVIDERS__X` and `APP__MAIL_A__PROT`. A key `a-` beside `a`. `__proto__` in the configuration and in the file, as a key and as a setting's name                                                                                                                                                                                                                                             |
| S-012.3  | 23, 27 to 32, 42  | A file with no, one and two line breaks; empty; 65,537 bytes; a folder. A pipe without a writer, with the limit set to 50 ms: the test's own process ends. A `Secret` in a text, in JSON, in each format of `util.format`, in `console.dir`, in a failed `assert.deepStrictEqual`, copied with `...`, and through `structuredClone`. A pipe whose writer comes late, and one whose writer pauses between two parts. A byte order mark                                                                                                                                                                                                                      |
| S-012.4  | 33 to 37          | `survey` asks for `password` and for `constructor`. A plugin that the resolution does not know asks for `host`. Changing a list throws, and the next `get` gives the old one                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| S-046.2  | 45 to 51          | Two runs at once, for Acme and Birch, each through two providers: neither sees a value of the other. Between two `get` of one context, both the address and the password change, the account is given up, and the secret is stopped: never an old address with a new password. The next call has the new values. A context that is kept after its run. A run for the operator while the workspace has an account and a `signature` of its own: only the operator's values, and none if there are none. The context of `start`, kept and used in a hook: `plugin.no_workspace` for an open setting, the value for any other. A required one without a value |
| S-012.5  | 38, 39            | The same values from other places; one other value; another secret; an optional secret set and not set. One mark is written out by hand                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Reports  | 40 to 43          | Each error with a marked value: it stands in no field of the result. A setting's name with a line break. The whole list for one app with a mistake of each kind, in order                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

## Changes

- 2026-12-23, by RFC 37 rule 6: `onlyInConfig` in rules 6 and 52.
- 2026-12-23: rules 45 to 51 and rule 37. By S-046.2, a workspace changes a value without a new start. How a plugin opens a setting, and where the values of a workspace are stored, comes with the design of S-046. Until then no setting is open.
- 2026-12-23, by RFC 20: the framework has settings of its own under the key `core`. Which of them are required is up to the caller of `loadApp`.
- 2026-12-23, by RFC 23: `PluginContext` has `data`, for a service that an action or a hook calls (rule 53 there).
- 2026-12-23, the fix of `plugin.undeclared_setting` names what the manifest has.
- 2026-12-23, by RFC 26: rule 15 names `.env`.
- 2026-12-23, rule 13: a broken line in `.env`.

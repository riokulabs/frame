# RFC 15: The lock file

Status: accepted

Stories: S-013.1 to S-013.3

Decisions used: FND-07, FND-08, FND-10, FND-11, FND-21, EVO-12, CON-16, DEV-01

Decisions added or changed: none

## Summary

`lockApp` resolves an app and writes what came out to `plugins.lock.json`: each capability with its provider, and each plugin with its version and its whole manifest. The file is committed, so a change
stands in the review. `loadApp` compares the app with that file before anything else happens, and refuses it when they differ. It never writes.

This adds one step to loading an app (RFC 9): after the keys are checked, before the settings are read (RFC 10).

## Example

The app of RFC 9 enables `mail-a`, `mail-b` and `survey`, and chooses `mail-a` for `comm.notify`. After locking, `plugins.lock.json` holds this, here without the plugins `mail-a` and `mail-b`:

```json
{
  "format": 1,
  "capabilities": {
    "comm.notify": {
      "provider": "mail-a",
      "version": "1.2.0",
      "chosen": true
    }
  },
  "plugins": {
    "survey": {
      "version": "2.0.0",
      "manifest": {
        "format": 1,
        "key": "survey",
        "module": "./dist/index.js",
        "requires": {
          "comm.notify": "^1.0"
        }
      }
    }
  }
}
```

The developer chooses `mail-b`, and installs a `survey` that wants more. Starting the app fails, and no code of a plugin has run:

```
error app.lock_mismatch
  The app is not what its lock file records.
  comm.notify moved from mail-a to mail-b
  comm.notify: version was "1.2.0", is "1.3.0"
  survey: version was "2.0.0", is "2.1.0"
  survey: extends["ticket"] now has "nps"
  survey: runsAs["grants"] now has "ticket.read"
  survey: runsAs["role"] is new: "survey.system"
  survey: uses["rawSql"] is new: true
  Where: plugins.lock.json
  Fix: if you want this, lock the app and commit the file. Otherwise install what it records.
```

Locking the app says the same lines, and writes the file. In the review, each of them is a changed line.

## Rules

### What stands in the file

1. The file is `plugins.lock.json` in the app's folder.
2. It holds an object with `format`, which is 1, `capabilities` and `plugins`, in this order.
3. `capabilities` has one name for each capability of the resolution (RFC 8). Its value has `provider`, `version` and `chosen`, in this order. `chosen` is true when the app's `providers` names the
   capability, and otherwise false.
4. `plugins` has one name for each enabled plugin, its package name. Its value has `version` and `manifest`, in this order.
5. `version` is the text under `version` in the `package.json` in the folder of the manifest. It is `null` when that file cannot be read as JSON, or has no text there.
6. `manifest` is everything that the manifest holds, also a field that this version of the framework does not know. RFC 9 rule 39 refuses such a field later, when the app is loaded.
7. Nothing else stands in it: no other part of the configuration, no value of a setting, no folder, no date.

### How it is written

8. It is JSON in ASCII, with the layout of `JSON.stringify(value, null, 2)` and one line break (`\n`) at the end.
9. In `capabilities`, in `plugins`, and in each object of a manifest, names are sorted, comparing with `<`. That holds for names such as `10` and `__proto__` too, which a JavaScript object would move or lose.
10. Lists keep their order.
11. Each character outside the range from space to `~` is written as `\u` and four hexadecimal digits. Nothing is cut. So no text can begin a line of its own or hide one.
12. A number is written as JavaScript writes it. One that is too large for JavaScript, such as `1e400`, is written as `1e999`, and below zero as `-1e999`. That is JSON, and it is read as the same value again. Two numbers
    that JavaScript reads as the same, such as 9007199254740992 and 9007199254740993, are the same here.

### Locking

13. `lockApp` reads the configuration, resolves the app and checks the keys (RFC 9 rules 1 to 23). A problem there is its result, and it writes nothing.
14. It loads no code of a plugin.
15. If the file there has a newer format (rule 28), the result is that problem, and nothing is written. An older framework would otherwise throw away what it cannot read.
16. If the file there is the same as the new text, apart from `\r\n` in place of `\n`, it is left alone.
17. Otherwise the text is written to a new file beside it, named `plugins.lock.json.<8 random hexadecimal digits>.tmp`, and brought to the disk (`fsync`). Then that file takes the name of the old one.
18. If a step of rule 17 fails, the result is `app.lock_not_written` with the reason, the old file is unchanged, and the new one is removed if that is possible.
19. The result says whether it wrote, and which differences there are between the old file and the new one (rules 32 to 38).
20. Without an old file, or with one that rule 27 refuses, there is nothing to compare. The result says which of the two it was, and has no differences.

### Comparing

21. `loadApp` compares after the keys are checked and only when nothing was wrong until then. With a problem, no setting is read, and no code of a plugin has run.
22. What the app is now is written by rules 2 to 12 and read again, and then compared with the file. So both sides went the same way, and only facts count: not the layout, the order of names, or the line ends.
23. No file gives `app.lock_missing`.
24. All differences together give one `app.lock_mismatch`.
25. `loadApp` with `config` or with `only` (RFC 12) is never refused because of the lock file. Both are for checks alone. So a developer can check a new provider before the choice is locked (S-010.4), and an app loaded with `only` never starts to work.
    - With `config`, also together with `only`, no lock file is read, because that app is made up for one run. `LoadedApp` then has no `lock`.
    - With `only` and without `config`, the whole app is compared as always. `LoadedApp` then has `lock`: `"fits"`, or the problem that would have refused the app. The report of a check shows it (RFC 12 rule 35).
26. Nothing but `lockApp` writes the file or creates one.

### A file that cannot be used

27. The file gives one `app.lock_invalid`, for the first of these that applies:
    1. It is no ordinary file (a pipe would never end), cannot be opened, is not UTF-8 or is not JSON, or lists and objects lie more than 23 levels inside each other. The error has the reason, and for JSON the line and the column (RFC 9 rule 4).
    2. It holds no object.
    3. `format` stands there once and is a whole number above 1.
    4. A name stands twice in one object. The error has the place of each such name once, in the form of rule 37, in the order in which the second one stands in the file.
    5. It does not have the form of rules 2 to 6: a name is absent or unknown, or a value is of another kind. The error has the first such place.
28. For line 3, the error says that the framework is too old for the file. For all others, it says to lock the app again.
29. 23 levels are the 20 of a manifest and the three around it, so every manifest that can be read can also be locked.
30. No `app.lock_invalid` shows a value from the file.
31. When there is a format 2, the framework reads 1 and 2 and writes 2 (EVO-12). Every later format stays an object with `format` in it, within 23 levels, so that an older framework still finds line 3.

### What a difference says

32. Differences are sorted: capabilities before plugins, then by name, then by place. In a capability and a plugin, places follow rules 3 and 4, names in a manifest are compared with `<`, and entries of a list go by number.
    At one place, what is gone comes first, then what is new, then the order of a list.
33. A capability or a plugin that only one side has gives one difference, whatever stands in it.
34. Otherwise there is one for each value that is not the same: a text, a number, `true`, `false` or `null`. Where both sides have an object, or both a list, only what is in it counts, also when one is empty.
    Where one side has an object or a list, and the other something of another kind or nothing, what the file holds there is gone, and what the app has is new, each value by itself. Only here, an empty object or list is a value too.
35. Two lists with nothing but texts, none twice, are compared by what they hold: one difference for each text that is gone, in the order of the file, then one for each that is new, in the order of the app. If the others
    stand in another order, that gives one more. An empty list counts as such a list. Where only one side has a list at all, and it is such a list with something in it, each of its texts is gone or new in this way.
36. All other lists are compared entry by entry, also when only one of the two is a list as in rule 35.
37. The text of a difference is the one of this table. `N` is the capability, `P` the package, `X` the place as in RFC 9 rule 17, seen from the capability, or for a plugin from its manifest. Texts are shown as in RFC 8
    rules 38 and 39, values always in their safe form, which for a number is that of rule 12.

    | Difference                         | Text                                                                                                                    |
    | ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
    | Another provider                   | `N moved from P to P`                                                                                                   |
    | A capability is new, or gone       | `N is new, provided by P <version>`, or `N is gone, P provided it`                                                      |
    | A plugin is new, or gone           | `P is new, version <version>`, or `P is gone, version <version>`, for a plugin with collections with the addition below |
    | A value differs                    | `N: X was <value>, is <value>`, or `P: X was <value>, is <value>`                                                       |
    | A value is new, or gone            | `P: X is new: <value>`, or `P: X is gone: <value>`                                                                      |
    | A text in a list is new, or gone   | `P: X now has <value>`, or `P: X no longer has <value>`                                                                 |
    | The texts of a list changed places | `P: X has another order`                                                                                                |

    If the recorded manifest of a plugin that is gone has a `schema` that is a list of texts with at least one, the text goes on: `. Its collections go with it, and their records stay in the database: <names>`, with commas between the names. That is what taking a plugin out does (RFC 18 rule 17).

    What a plugin may do gets lines of its own. They stand first among those of the plugin, and take the place of the others for `runsAs.grants` and for `writes`, `calls` and `emits`. All grants for one right are compared together, in any order:

    | Difference                                                                              | Text                                                                        |
    | --------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
    | A right without a grant before                                                          | `P: may do more: ticket.close is new, <grants>`                             |
    | A right that has no grant any more                                                      | `P: may do less: ticket.close is gone`                                      |
    | The grants for a right are not the same                                                 | `P: may do more or something else: ticket.update was <grants>, is <grants>` |
    | An entry is new in `writes`, `calls` or `emits` of an action or hook, also of a new one | `P: may do more: csat.close now has ticket.subject under writes`            |
    | An entry is gone there, also with its action or hook                                    | `P: may do less: csat.close no longer has ticket.subject under writes`      |

    `<grants>` shows each grant with `where`, `check` and `fields`. If one of them is absent, it says what that means: `where: every record`, `check: as where`, `fields: all but those that other plugins add`. The third line never says "less", also when a limit is new: a new `check` can allow what `where` did not, and a new list of fields can name one that was left out before. No yes is asked again when a right gets wider, so this is where somebody can see it.

    The version of a plugin has the place `version`. A version that is `null` is shown as `none`.

38. A text that the safe form would cut is shown from 10 characters before the first one in which it differs from the other side, or from its start if there are fewer, with `...` in front if something is left out. In a list, the
    other side is the text there that begins like it for the longest. Without another side, it is shown from its start.

### Where it lives

39. The types and codes are in `contracts`, `lockApp` and the comparison in `kernel`.

## Tables and types

No tables. In `contracts`:

```ts
export interface LockFile {
  format: 1;
  capabilities: Record<string, { provider: string; version: string; chosen: boolean }>;
  plugins: Record<string, { version: string | null; manifest: Record<string, unknown> }>;
}
export interface LockDifference {
  capability?: string; // this one, or plugin
  plugin?: string;
  place: string; // "" for the whole capability or plugin
  kind: "new" | "gone" | "changed" | "order";
  recorded?: unknown; // absent for "new" and "order"
  found?: unknown; // absent for "gone" and "order"
  text: string;
}
// RFC 9, with the codes that this RFC adds:
export type LockCode = "app.lock_missing" | "app.lock_invalid" | "app.lock_mismatch" | "app.lock_not_written";
export interface LockProblem {
  code: LockCode;
  plugins: string[]; // for app.lock_mismatch, each plugin with a difference, otherwise none
  differences: LockDifference[]; // for app.lock_mismatch, otherwise none
  message: string;
  where: string[];
  fix: string;
}
export type LockOutcome =
  | { ok: true; written: boolean; before: "compared" | "missing" | "invalid"; differences: LockDifference[] }
  | { ok: false; problems: (LoadProblem | ResolveProblem | LockProblem)[] };
```

In `kernel`:

```ts
export function lockApp(appFolder: string): Promise<LockOutcome>;
```

The problems of `loadApp` get `LockProblem` too. `LoadedApp` gets `lock?: "fits" | LockProblem`, which is there only with `only` and without `config` (rule 25).

## Errors

| Code                   | When    | `message` and `where`                                                                                     | `fix`                                                                                 |
| ---------------------- | ------- | --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| `app.lock_missing`     | Rule 23 | The app has no lock file. The full path                                                                   | Lock the app, and commit the file                                                     |
| `app.lock_invalid`     | Rule 27 | What is wrong. The full path with line and column, or `plugins.lock.json: <place>`                        | Lock the app again. For a newer format: use a newer framework                         |
| `app.lock_mismatch`    | Rule 24 | "The app is not what its lock file records.", then the text of each difference on a line. The file's name | If you want this, lock the app and commit the file. Otherwise install what it records |
| `app.lock_not_written` | Rule 18 | The reason that the system gives. The full path                                                           | Make the folder writable, or free some space                                          |

## Security and tenancy

- **Who may do this:** whoever can change the app's files. No request reaches it. Someone who can change the lock file can also change the app, so the file protects against surprise, not against them.
- **A stranger's app** can be locked without running anything of it.
- **What a plugin wants more** stands in the file as the plugin says it, never only as a checksum. Rule 11 keeps a manifest from hiding a line or writing one of its own. A manifest is a promise, and nothing here checks that the
  code keeps it (TRU-09).
- **A check is not protected by the lock file.** It runs the code of the providers that it checks, with the app's settings and secrets, whatever the lock file says of them. Often somebody has just chosen them. But a tool that updates packages can also have brought
  a new version, and nobody has read what it states. The report says that the app is not what was locked, yet only after that code has run. "Passed" says that promises are kept, and is no yes to the change. So do not check a change that nobody has read on a computer that has real secrets.
  Only starting an app is protected.
- **Much at once:** nothing limits how much a plugin states, so one line that matters can stand behind thousands. And of a new plugin, the run names only the version. The file has a line for each fact, and the review of the file is what counts.
- **Secrets:** no value of a setting is written or shown. A manifest is public with its package, so what its author wrote there is no secret.
- **Changed code** under the same version and with the same manifest is not noticed. For packages, the package manager's own lock file does that.
- **A crash while writing** leaves the whole old file or the whole new one. The unfinished file of rule 17 may stay. It is never read and can be deleted.
- **Two at once:** each writes a whole file, and the last one stays. If something changed in between, the next start finds the difference.
- **Workspaces:** there is nothing of a workspace in it.

## What we did not choose, and why

| Alternative                                            | Why not                                                                                                                                                                                    |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A checksum of each manifest, as the design plan had it | One short line for each plugin. But a review then sees that something changed, and not that a plugin now reads all tickets                                                                 |
| Sentences in place of the manifest                     | "May read all tickets" is easier to read than `"ticket.read"`. But each field needs its sentence, a field without one would be missed, and two fields could share one                      |
| One list with one line for each fact                   | Shorter. But the lines of two plugins would touch, so Git could not merge two changes. Tried with the chosen form: a change to the last line of one plugin and the first of the next merge |
| Only the plugins that provide something in use         | A plugin that nobody uses also runs its code                                                                                                                                               |
| Locking by itself when there is no file                | A server without the file would then agree to whatever is installed                                                                                                                        |
| Writing into the old file                              | A crash leaves half a file                                                                                                                                                                 |
| The app's `mayWrite` in the file too                   | It is the app's own text, and its change already stands in the review of `app.config.json`                                                                                                 |

## Left out

- A command that locks an app. Until then, `lockApp` is called from code, and whoever prints a problem names the command that there is.
- The order of hooks and of the start. Both follow from what the file holds.
- Asking for a yes when a plugin states more than before.

## How to test it

`lockApp` and `loadApp` on small apps in a temporary folder. Each plugin writes a file when it is loaded. The expected lock file is written by hand.

| Criteria | Rules              | Test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| -------- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S-013.1  | 1 to 12, 19, 20    | The example, whole. Another provider: only lines of `comm.notify` differ. A `survey` with three statements more. The same app in another folder, with its plugins listed in another order: the same text. A manifest with the names `10`, `9` and `__proto__`, a line break, U+202E, an empty list, `1e400`, `-1e400` and 20 levels: locked, and then loaded. A `package.json` without a version. `git merge-file` with a change in each of two neighbours                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| S-013.2  | 13 to 18, 26       | `loadApp` with and without a file: the folder is unchanged. A wrong configuration, an app that does not resolve, a bad key: the old file is unchanged, no plugin ran. A folder without the right to write. The step that renames fails: old file whole, no new one left. The file with `\r\n`: left alone. A newer format: left alone                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| S-013.3  | 21 to 25, 32 to 38 | Each line of the table in rule 37. A provider changed by hand. A choice that changes nothing, added and taken away. Three differences in one run. `true` that becomes a list, `["low"]` that becomes `["low", 5]`, `["a"]` that becomes `["a", "a"]`, `{}` that becomes `{ "limit": 1 }`, `[]` that becomes `[1]` and `["a"]`, a text that becomes an object, and back. `["a", "b"]` that becomes `["c", "b"]`. A text of 300 characters, and one in a list, that changes at its end; one with characters outside ASCII. The same facts with another layout: loaded. With `config`, alone and together with `only`, in a folder without a lock file and in one with a file that does not fit: loaded, and no `lock`. With `only` alone: no file, one that fits, one that does not fit because a version changed, and one that cannot be used: the app is loaded each time, and `lock` says which it was. A mismatch and a wrong setting: only the first |
| S-013.3  | 27 to 31           | Each line of rule 27, and two of them at once. The marks of a merge that was not finished. Two providers. A name twice inside a manifest. A folder with the name of the file, and a pipe                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |

## Changes

- 2026-12-23, rule 37: a plugin that is gone names its collections. Nobody saw that `csat.survey` went with it.
- 2026-12-23, rule 37: more rights of a plugin are called that. In a trial, a plugin that could suddenly change every field gave the line `no longer has "priority"`.

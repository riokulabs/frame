# RFC 56: Commands for an app that exists

Status: accepted

Stories: S-104.1 to S-104.4

Decisions used: DEV-01, DAT-03, TRU-09, OPS-01, DEV-03, FND-10, TRU-07, EVO-08

Decisions added or changed: none

## Summary

Each answer of the command line says which command comes next, in parts that a program can run. `status` says what the app has and how it stands, without running its code.

`collection add` and `field add` write schema files in the right form, with new IDs. `plugin add` shows everything that a plugin wants, asks once, and writes the configuration and the lock file together. `plugin remove` takes out all that belongs to it.

A command writes only after the change was checked. The files stay the source: whoever writes them by hand gets the same app.

## Example

```
$ fw collection add book --plural books --scope workspace \
    --field "title:string,required,max=200,personal=no" --field "isbn:string,unique,personal=no"
Written: schema/book.json
  title  string, required, at most 200 characters
  isbn   string, unique
  Not said, so: isbn is not required; the records can be changed; plugins may add fields
Nobody may read a book before a role in access/ names it.
Next: fw migrate plan, because the tables do not have this yet
```

```
$ fw plugin add @example/csat
@example/csat 1.4.0
  Adds: the collection csat.survey, the field csat.score to ticket
  Reads ticket (its role), writes ticket (a hook)
  Keeps a ticket from being deleted that a survey points to
  Offers: nothing. Needs the setting settings["csat"]["from"]
May it do all of this, and may its code run in this app? [y/N] y
Its code asks for one thing more: it writes customer (the action csat.clean)
May it do this too? [y/N]
```

The end of an answer with `--json`:

```json
{
  "next": {
    "command": ["fw", "migrate", "plan"],
    "why": "the tables do not have this yet",
    "does": [],
    "needs": []
  }
}
```

## Rules

### What comes next

1. An answer (RFC 26 rule 9) has `next` beside `ok`, `result` and `problems`. It is `null` if nothing is left to do before the app runs with what is in its files. In words, the last line names it, or says that nothing is left. After `create`, `command` is `null`, because the packages of the new app are not installed and this program does not install any: `why` says to go into the folder, to install them, and then to run `dev`, as the text of `create` does (RFC 55 rule 51).
2. After a success, `next` is the first of these that holds:

   | What is left                                                                                                 | `command`                        |
   | ------------------------------------------------------------------------------------------------------------ | -------------------------------- |
   | A plugin was taken out by this command                                                                       | `check`                          |
   | `dev` runs for this folder (RFC 55 rule 3), so nothing is left                                               | `next` is `null`                 |
   | The lock file is missing, or is not that of the app                                                          | `resolve`                        |
   | The model is not that of `next.json`, or of the last migration                                               | `migrate plan`                   |
   | There is a `next.json`                                                                                       | `migrate finish`                 |
   | The command asked the database, `dev` keeps its tables (RFC 55 rule 27), and they are not those of the files | `dev`                            |
   | The command asked it, and a finished migration is missing                                                    | `migrate expand`                 |
   | The command did not ask it, and the app has a collection                                                     | `status --database`              |
   | The command asked it, and its `state` is `unknown`                                                           | `null`, and `why` has the reason |
   | An app runs from this folder (RFC 30 rule 45)                                                                | `next` is `null`                 |
   | None of these                                                                                                | `start`                          |

3. After a failure, `next` belongs to the first problem. Each problem gets `next` too, if a command repairs it. If only a file helps, it is `null`, and `where` and `fix` name the file and the place.
4. `command` begins with the name of the program, and holds each argument as a part of its own. Run in the same folder, it is about the same app and the same places: if the command was given `--app`, or another option that names a place and that the next one takes too, `command` has it with the same value, as one part such as `--app=../shop`. Rule 7 does not hold for these values, because whoever asked typed them. In words, a value with a sign outside of rule 7 stands in quotes for the shell.
5. `does` holds, in this order, what applies to that command: `runs_code` (of the app or a plugin), `reads_outside` (a value from outside the app), `connects` (to a database), `sends_secret` (a password goes to the host that the app names). Every command that connects also has `sends_secret`. It is a fact of each command, and stands in its `--help` as well. In words, the line says it too.
6. `needs` holds what the command does not get by itself: `yes` if it asks for one, `target` if it deletes for good (RFC 26 rule 29), and the name of each option that is still missing, such as `--name`. A yes is never in `command`.
7. A name from a file or a plugin is in `command` only if it matches `^[A-Za-z0-9_@][A-Za-z0-9_@./:-]*$`. Otherwise `command` is `null`, and `why` says what to do in words, with the name as RFC 26 rule 16 shows it.
8. `cli.no_app` says that `app.config.json` makes a folder an app, shows `{ "app": "my-app", "plugins": [] }`, and has `create` as `next`.
9. `--help --json` gives one object for a command: `name`, `about`, `does`, and `options` with name, type, whether it is needed, whether it can stand several times, and what it means. Without a command, it is the list of all of them in the same form.

### How the app stands

10. `status` reads files alone: `app.config.json`, the manifests, the schema files, the lock file and the migrations. It runs no code, reads nothing from outside, connects to no database and writes nothing. Whether an app runs from this folder, it asks the sockets in `.run`. An app that somebody runs from another folder does not count.
11. `result` has:

    | Name          | What                                                                                                                      |
    | ------------- | ------------------------------------------------------------------------------------------------------------------------- |
    | `app`         | `name`, and `version` from its `package.json`, or `none`                                                                  |
    | `framework`   | Its version                                                                                                               |
    | `plugins`     | For each: package, `key`, `version`                                                                                       |
    | `collections` | For each: `name`, `owner`, `file` if it is one of the app, `scope`, and `fields` with `name`, `type`, `owner`, `required` |
    | `lock`        | `ok`, `missing` or `differs`, with the differences of RFC 15                                                              |
    | `migrations`  | How many are finished, the name of the last one, whether there is an unfinished one, and whether the model differs        |
    | `database`    | Rules 13 to 15                                                                                                            |
    | `isFollowed`  | Whether `dev` runs for this folder                                                                                        |

12. With a mistake in a file, `result` has every part that does not need this file, and the others are `null`. The problems are those of `check`, and the exit code is 1. That something is left to do is no problem.
13. Without `--database`, `database` is `{ "state": "not_asked" }`, and the words name the option.
14. With it, the settings of the target are read as RFC 26 rule 28 says, and the journal is read with the account of the app. `state` is `ok`, with `missing`, the finished migrations that are not expanded there, and `followsFiles`, whether `dev` keeps its tables. This works on a production target too, because it only reads. The help of `status` says that `--database` sends a password to the host that the app names, so it is only for an app that one trusts. `why` says it too where `next` is `status --database`.
15. After 5 seconds, or if a setting is missing or the database cannot be used, `state` is `unknown`, with the code and the reason. The rest of the answer is there, and this changes no exit code.
16. The words name the target only if a person is there (RFC 26 rule 12). Otherwise, and with `--json`, the answer has `targetLeftOut: true`, and the reason of rule 15 names neither host nor database.
17. No value of a setting is in the answer.

### Adding a collection or a field

18. `collection add <name>` takes `--plural`, `--scope`, `--title`, `--append-only`, `--closed`, and `--field` as often as there are fields. `field add <collection> <field>` adds one.
19. A field is `<name>:<type>`, then after commas the settings of S-020 for this type: `required` and `unique` alone, the others as `<setting>=<value>`. `personal` is `yes` or `no`. The options of an `enum` are divided by `|`.
20. `--input <file>`, or `-` for standard input, takes the same as JSON: for a collection the content of its file, and for a field one entry of `fields`. IDs are left out there. This way takes everything that a file can hold, also a `state` field, and a text with a comma. It cannot stand beside a field of rule 19.
21. These have to be said: the plural, the scope, `personal` of each field, and what a type cannot do without, such as `options`. A person is asked for each that is missing. Without one, the answer is `cli.missing_value`, which names all of them with the values that they may have.
22. Everything else that can be said and was not stands in the answer under `assumed`, with its value and what that means.
23. New IDs are `col_`, `fld_`, `st_` or `tak_` and 12 random characters of `a-z0-9`. None is one that a file or a migration of the app has, also of something that was removed.
24. The collection goes to `schema/<name>.json`. If this file is there, the answer is `cli.invalid_value`, and it stays.
25. The field goes to the end of `fields` in the file of its collection, wherever that is. The text of the file changes only there, with the indentation of the entry before it. The new text is read again before it is written, and has to hold the old content with this field and nothing else.
26. Before anything is written, the schema files are checked with the change, merged with the plugins, and compared with the last migration (RFC 13, RFC 18). If that finds a problem that was not there before, or one in the file that changes, all of these are given and nothing is written. Other problems that were there before come as warnings.
27. A field for a collection of a plugin or of the core gives `cli.not_of_app`, which names its owner.
28. The answer to `collection add` says that nobody may read it before a role names it, and that roles stand in `access/`. The answer to `field add` says that records that are there already stay without a value.
29. `--help` of both lists every type, with its settings, which of them it needs, their limits, what counts without them, and an example. It is made from the table that also checks the files, so it cannot differ from it.

### Adding a plugin

30. `plugin add <package>` takes a package that is installed. Otherwise the answer is `plugin.not_installed`, and nothing is installed.
31. If the plugin is in the configuration and the lock file has it, the answer is `added: false`, and nothing changes. If only the lock file lacks it, the computer stopped between the two files: the command goes on at rule 32, and at the end writes the lock file.
32. First comes what the plugin states, from its manifest and schema files:
    - its version, its collections, and each field that it adds to a collection of somebody else
    - each right for which the app has to say yes, with the reason: `mayUse` (RFC 22 rule 19) for its role, `mayWrite` (RFC 14 rule 55) for its hooks, and `mayHold` (RFC 13 rule 90) for its relations
    - the capabilities that it offers and needs, and the addresses that it answers
    - each setting that it needs and that has no default
33. None of its code runs before there is a yes to all of these together and to running it. A person gives one yes. Without a person, `--may-use`, `--may-write` and `--may-hold` have to name each right, one option for each, and `--run-code` has to stand there.
34. If one is missing, the answer is `cli.missing_value`. It names all of them as they have to be typed. There is no option that says yes to everything.
35. An option for a right that neither the manifest nor the code asks for gives `cli.invalid_value` at the end, and nothing has changed. So no yes is written that means nothing.
36. Yeses for this package that stand in the configuration from before do not count. They are replaced.
37. If another plugin offers a capability that this one offers too, and `providers` has no choice, a person is asked which one the app uses, also if nobody needs it. Without a person, `--provider <capability>=<package>` says it, or it is missing as in rule 34. A choice that is there stays.
38. Then a child process checks the app as `check` does (RFC 26 rules 14 and 17 to 24), with the configuration as it would be. It gets that through the pipe, and no file has it yet. The migrations and the lock file are not compared.
39. If the only problems are missing yeses (`access.needs_yes`, `action.write_not_allowed`, `schema.needs_yes`), these are asked as in rules 33 and 34, and the child runs again. Any other problem ends the command, and nothing has changed.
40. At the end, the configuration has the plugin at the end of `plugins`, exactly these yeses, and the choices of rule 37. The app is locked with it, and the types are written (RFC 26 rule 51).
41. The answer names each setting that is needed, its place in `app.config.json`, and the name of its variable. It says that nobody looked whether there is a value.

### Taking a plugin out

42. `plugin remove <package>` runs no code, reads nothing from outside and asks no database. A package that neither the configuration nor the lock file has gives `cli.invalid_value`, and nothing has changed. The answer names the package that has this text as its key, or else the closest one. If only the lock file has it, the computer stopped between the two files: the command goes on at rule 46, and writes the lock file.
43. The answer is `cli.plugin_in_use`, with each place, and nothing has changed, if one of these needs it: a schema file of the app or of another plugin that names one of its collections, an entry of the configuration for another plugin that names something of it, or a plugin that needs a capability that only it offers.
44. If another plugin offers the same capability, that one counts from then on, and the answer says so. If several do, rule 37 holds.
45. These go: its entry in `plugins`, its yeses, `settings["<key>"]`, and each entry of `providers` that names it. The answer names each of them, and of the settings only the names.
46. The app is locked, and the types are written.
47. The answer says that its records stay in the database (EVO-08), that the code of the app was not looked at, and that `check` does not see what an action asks for only while it runs.

### Writing

48. The commands of rules 18, 30 and 42 take `--try`: the answer is the same, with `tried: true`, and no file has changed. `plugin add --try` asks as always, because the code runs.
49. Only one of them writes at a time in a folder, by the way of RFC 55 rule 3, with `change-` in the name of the socket. The second one gets `cli.busy`.
50. Each file is written beside its place and brought to the disk. Right before it takes the name of the old one, the old one is read again. If it is not what the command began with, the answer is `cli.busy`, and nothing has changed.
51. The configuration takes its place first, and then the lock file. No signal ends the command between the two. If the second one fails, the old configuration is put back.
52. If the computer stops between the two, `check` gives `app.lock_mismatch`, and the same command repairs it. So does `resolve`.
53. `app.config.json` changes only at the places of rules 40 and 45, as in rule 25. An object that is empty after that is removed.

## Tables and types

No tables.

```ts
// cli
export interface Next {
  /** `null`: no command does it, and `why` says what is left. */
  readonly command: readonly string[] | null;
  readonly why: string;
  readonly does: readonly ("runs_code" | "reads_outside" | "connects" | "sends_secret")[];
  readonly needs: readonly string[];
}
// CliAnswer gets:   readonly next: Next | null;
// CliProblem gets:  readonly next?: Next;
// Command gets:     readonly does: Next["does"];
// Option gets:      readonly several?: true;

// schema
export interface TypeHelp {
  readonly type: string;
  readonly settings: readonly {
    readonly name: string;
    readonly needed: boolean;
    readonly values: string;
    readonly without: string;
  }[];
  readonly example: string;
}
export const typeHelp: readonly TypeHelp[]; // rule 29

// contracts
type JsonPlace = readonly (string | number)[];
/** Rules 25 and 53. Gives the new text, and leaves everything else in it as it was. */
export function changeJson(
  text: string,
  change: { readonly add: Json; readonly at: JsonPlace } | { readonly remove: JsonPlace },
): string;
```

```
packages/core/cli/src/
  next.ts
  commands/   status.ts  collection.ts  field.ts  plugin.ts
  change/     write-both.ts  field-text.ts
packages/core/schema/src/check/   type-help.ts
packages/core/contracts/src/      change-json.ts
```

## Errors

| Code                   | Exit | When                     | What to do                                                 |
| ---------------------- | ---- | ------------------------ | ---------------------------------------------------------- |
| `cli.missing_value`    | 3    | Rules 21, 34, 37         | Give the options that it names                             |
| `cli.invalid_value`    | 2    | Rules 19, 20, 24, 35, 42 | The place in the option is named, and what may stand there |
| `cli.not_of_app`       | 1    | Rule 27                  | Add the field to a collection of the app                   |
| `cli.plugin_in_use`    | 1    | Rule 43                  | Change the places that it names first                      |
| `cli.busy`             | 1    | Rules 49 and 50          | Run it again                                               |
| `plugin.not_installed` | 1    | Rule 30                  | Install the package with your package manager              |

Beside these, the commands give the codes of `check`.

## Security and tenancy

- **The app of a stranger:** `status` without its option, `collection add`, `field add` and `plugin remove` run no code, read nothing from outside and connect to nothing. `plugin add` is so up to the first yes. A command that is named as the next one says what it does (rule 5), so nobody is led from a safe question into running strange code. The same holds for a secret: `status --database` sends one to the host that the app names, and `sends_secret`, `why` and the help say so (rules 5 and 14).
- **A plugin that states less than it does:** its code runs after the first yes, and can then do what every plugin can (FND-05). What it states and what the check finds is what an honest one wants. The question says that its code will run.
- **Text that runs:** a name with `;`, a line break or a hyphen in front never gets into `command` (rule 7).
- **Who said yes:** an assistant at a terminal can type it. The change of `app.config.json` stands in the review.
- **The name of the target** is never given to a program (rule 16), because a command that deletes for good asks for it.
- **Two at once, and a crash:** rules 49 to 52.
- **Workspaces:** none of these commands touches a record.

## Changes to other RFCs

- **RFC 26:** rule 1, the new commands. Rule 2, `--help` with `--json`. Rule 4, an option that says so can stand several times. Rule 9, `next`.
- **RFC 54:** nothing changes. `start.next` has `command` and `needs` in the form of `Next`.

## What we did not choose, and why

| Alternative                                             | Why not                                                                                                                                |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| Questions only, step by step, as other tools make files | Pleasant for a person. But a program cannot answer, and a person who knows what they want types the same ten times                     |
| Writing a file and letting `check` complain             | Less code. But then there is a broken file, and whoever asked has to find out what to take back                                        |
| Writing the whole file anew                             | No change in the middle of a text. But then the order and the layout of somebody's file change, and the review shows every line        |
| One question for each right                             | More to think about for each. But with ten questions, people say yes ten times. One list is read                                       |
| `plugin add` also installs                              | One command less. But then the code of a package comes to the computer before anybody saw what it wants, and package managers differ   |
| `next` only as a sentence                               | It is there already in `fix`. But a program would have to take it out of the text                                                      |
| IDs made from the names                                 | Easier to read in a review. But after a rename they lie, and the ID of something that was removed could come back with its old records |

## Left out

- Changing and removing collections and fields, and roles and actions, by command (S-104, "Not included").
- Commands that plugins and the app bring. They get a design of their own, and `next`, `does` and `needs` hold for them too.
- Looking for packages and installing them.

## How to test it

| Story   | Rules    | Test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S-104.1 | 1 to 6   | From an empty folder to an app that answers, only by installing once, as `why` says after `create`, and then running what `next` says and filling in what `needs` names. Each row of rule 2, compared whole. A database that is away: no command, so whoever follows `next` stops. An app of this folder that runs, and one of a colleague on the same database. With `--app` from the folder of another app: what `next` says changes the app that was asked about, and the other one stays. Each code of `check` that has a command |
| S-104.1 | 7        | **(S)** A plugin and a collection whose name has `;`, a space or a line break, or begins with a hyphen: no `command`                                                                                                                                                                                                                                                                                                                                                                                                                  |
| S-104.2 | 10 to 12 | **(S)** An app whose code and plugins would write a file, with a password in `.env`: no file, no connection, no password. `next` has `sends_secret` in `does`. A mistake in each kind of file: the other parts are there                                                                                                                                                                                                                                                                                                              |
| S-104.2 | 13 to 16 | Both databases: all there, one migration missing, away, an answer that never comes (5 seconds), a setting missing. Without a terminal, no answer has the host or the name                                                                                                                                                                                                                                                                                                                                                             |
| S-104.3 | 18 to 29 | Each type in the short form and as JSON, read again by `check`. A field in a file with tabs, on one line, and with an unusual order: the difference is this field alone. Everything that has to be said, missing at once. A name that is taken, one of a removed field, a collection of a plugin                                                                                                                                                                                                                                      |
| S-104.4 | 30 to 41 | **(S)** A plugin that writes a file when it is loaded: no file before the yes. One that asks for more in its code. Each yes missing, one too many, an old one in the configuration. Two that offer the same. A no at each question: both files are as before, byte for byte                                                                                                                                                                                                                                                           |
| S-104.4 | 42 to 47 | Each place of rule 43. The key in place of the package, a package that is not there, and one that only the lock file has. Another plugin that takes over, and two of them. The settings are named without their values. Added again: every question comes again                                                                                                                                                                                                                                                                       |
| S-104.4 | 48 to 53 | Ended at each step of writing: both files are old or new, or `check` says so and the same command repairs it. Two commands at once, 50 times. A file that changes while a question stands: `cli.busy`, and the change is still there                                                                                                                                                                                                                                                                                                  |

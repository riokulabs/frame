# RFC 26: The command line

Status: accepted

Stories: S-032.1 to S-032.4, and S-032.5 without its two times

Decisions used: DEV-01, DEV-02, DEV-03, DEV-04, OPS-01, BEH-01, CON-16

Decisions added or changed: none. It changes RFC 10, 19, 20 and 23, as listed under "Changes to other RFCs"

## Summary

One program does each task of an app developer. A person, a build server and an agent use the same commands and get the same answers. `check` says whether an app holds together, without starting it.

`fw` stands for the name of the program, which is not decided yet.

## Example

Ana renames a field and asks:

```
$ fw check
actions/reply.ts: ticket.reply: writes[1]
  action.unknown_field: "ticket.titel" is no field of ticket
  Repair: write "ticket.title"
Not checked: values from outside the app, database
```

It ends with 1. The build server runs `fw check --json` on the same files and gets the same problem:

```json
{
  "ok": false,
  "result": { "notRun": [], "notChecked": ["outside", "database"], "notFollowed": [] },
  "problems": [
    {
      "code": "action.unknown_field",
      "where": ["actions/reply.ts: ticket.reply: writes[1]"],
      "message": "…",
      "fix": "…"
    }
  ]
}
```

Later she empties her test database. The program shows `kontor_dev@localhost:5432`, its 12 tables and 4,310 records, and she types that name. On the build server the same command gets `--target kontor_dev@localhost:5432`.

## Rules

### Commands

1. These are the commands:

   | Command                                           | Does                                                            | Rests on          |
   | ------------------------------------------------- | --------------------------------------------------------------- | ----------------- |
   | `check [--all]`                                   | Rules 17 to 25                                                  | RFC 20            |
   | `resolve`                                         | Chooses the plugins and writes the lock file. Rule 51           | `lockApp`, RFC 15 |
   | `types`                                           | Rule 52                                                         | RFC 46            |
   | `migrate plan [--answers <file>]`                 | Writes `next.json`. The file holds the `Answers`. Rule 51       | RFC 18            |
   | `migrate finish --name <slug>`                    | Closes it                                                       | RFC 18            |
   | `migrate expand`                                  | First part of each new migration                                | RFC 19            |
   | `migrate contract [--try] --target`               | Second part. **Deletes for good**                               | RFC 19            |
   | `database reset`                                  | Rules 32 to 35. **Deletes for good**                            |                   |
   | `action run <name> --workspace --as --input`      | Rules 36 to 41                                                  | RFC 23            |
   | `create <folder> --engine`                        | Rules 42 to 46                                                  |                   |
   | `workspace create <name>`                         | Makes a workspace, in an app with many                          | RFC 35 rule 18    |
   | `jobs [--schedules] --name --workspace`           | What has failed, or the work at fixed times                     | RFC 43 rule 97    |
   | `jobs retry <id>`, `jobs retry --name`            | Starts failed jobs again                                        | RFC 43 rule 98    |
   | `state`                                           | Says whether all is well with the app that runs here            | RFC 30 rule 46    |
   | `env create`                                      | Writes the files with passwords for an app that somebody cloned | Rules 53 to 56    |
   | `member add --name --roles --address --workspace` | Makes a member with roles                                       | RFC 38 rule 25    |
   | `key new tokens --old-ends --target`              | Makes a new key for the seals of tokens                         | RFC 63            |
   | `token create`, `token replace`, `token stop`     | With the asker of `--as`                                        | RFC 39 rule 33    |
   | `api accept [--allow-breaking]`                   | Writes `api.json`. Needs no database                            | RFC 37            |
   | `api describe [--openapi 3.1]`                    | Writes the description. Needs no database                       | RFC 37            |
   | `mail test <address>`                             | RFC 51 rule 22                                                  | RFC 51            |
   | `start`                                           | `runApp`. Rules 9 to 16 do not hold for it                      | RFC 11, RFC 20    |
   | `dev [--target]`                                  | Starts the database, runs the app, and follows its files        | RFC 55            |

2. Every command takes `--help` and `--json`. `start` goes on, so with `--json` it writes one object for each event (RFC 54), and rule 9 holds for it only as RFC 54 rule 14 says. Those that delete for good, and `action run`, take `--try`.
3. The app is the nearest folder with an `app.config.json`, from the present one upwards. `--app <folder>` names another one. Without such a file anywhere, the answer is `cli.no_app`, which names the folder where the search began, and nothing is loaded. If `--app` names a folder without it, the answer is `app.config_not_loaded` (RFC 9 rule 3).

   Unless `--app` named the folder, the owners are looked at before the file is read. Each of these has to belong to whoever runs the command: the file, its folder, and every folder above it. If a link leads to the file, the link and the folders of its target count too. A folder above, and a link, may also belong to root. The file and its folder may too, if neither its group nor others can write there, as in an image. If one of them belongs to somebody else, or nobody can say to whom, the answer is `cli.foreign_folder`, and nothing further up is taken. Otherwise somebody could put an app into `/tmp`, and `check` in a folder below would run their code. What is loaded is the path without links that was looked at. Windows has no such owners, so nothing is looked at there.
4. Options are read with `parseArgs` of Node.js, in strict mode. An option that is given twice is wrong.
5. An unknown command or option gives `cli.unknown_command` or `cli.unknown_option`, before anything of the app is read. It suggests the nearest known name, if at most 2 letters have to be changed, added, removed or swapped.

### Answers

6. The exit code is 0 for success, 1 for problems, 2 for wrong use, and 3 for a missing yes or value. The table under "Errors" says which code has which.
7. If several hold, only the first of these is given: wrong use, `cli.production_target`, a missing yes or value, a wrong target, `cli.busy`.
8. `migration.confirm_loss` and `migration.confirm_package` are a missing yes: 3.
9. With `--json`, standard output is one JSON object and a line feed, written at the end: `ok`, `result` and `problems`. `result` is `null` if there is none.
10. Each problem has `code`, `where`, `message` and `fix`. `where` is a list of texts. A place of RFC 13, 17 and 18 becomes one text, such as `csat: schema/survey.json: fields[1].name`, as in the report of `runApp`.
11. Without `--json`, the same goes to standard output as text. What goes on in between, and each question, goes to standard error.
12. A person is there if standard input and standard error are terminals, and `--json` is not given. Only then a question is asked.
13. Otherwise a missing yes or value gives `cli.missing_value`, which names the option. It never says the name of a target. This is found out before any code is loaded and before the database is asked, so it takes less than 1 second.
14. A command that loads code of the app or a plugin does so in a child process. What that code writes to its outputs is thrown away. The result comes over a pipe of its own. The parent takes at most 10 megabytes from it, checks its form, and treats each text in it by rule 16. So nothing that is printed by mistake gets into the JSON or a log. A plugin that wants to can still reach the terminal: it runs with the rights of the person.
15. If something throws that should not, or the child ends without a result, the answer is `cli.internal_error`. It has the kind of the error and the places in the code, and never its text, because a driver may put a password there.
16. Texts of plugins and of the app's own files, also the name of the target, are shown as RFC 9 rule 45 says. So no control character reaches the terminal.

### The check

17. `check` runs `prepareApp` (RFC 20) with `outside: false`. Its steps are those of RFC 20 rule 1.
18. `outside: false` means that no variable, no `.env`, no file of `APP_SETTINGS_FILE` and no reference is read. The child then gets only `PATH`, `HOME`, `TMPDIR` and `LANG` from the environment. A value that is absent is then no problem. One that stands in `app.config.json` and is wrong is a problem as always.

    If the code of a plugin or of the app throws, the text of that error is never shown, and nothing else that the thrown value brings along: it could hold a password, and an answer is stored and passed on. The answer names the plugin or the file, and says to start the app to see the text.
19. The tables are made for the engine that `app.config.json` names. If it names none, they are made for both, and a problem that both have is given once.
20. The answer has `notRun`, the steps that could not run because of a problem, and `notChecked`: `outside`, `database`, and `migrations` if an app with collections has no finished one yet (RFC 20 rule 30). `notFollowed` names each secret whose reference nobody followed, by its place in the settings.
21. With `--all`, values from outside are read and checked. If that worked, the database is opened and compared with `fits` (RFC 19). Whatever is in `notRun` or `notChecked` then means exit code 1.
22. Warnings are shown and do not change the exit code. With `--json` they are in `result.warnings`.
23. The child writes the name of each plugin, or of the file of the app, to the pipe before it loads it, with a write that waits. After 60 seconds, the parent ends the child with `SIGKILL`. The answer is `plugin.load_failed` or `app.load_failed` for the last name. The text says that this was loading then, and that any code in the process may have done it, such as a timer of another plugin or a condition of an access rule.
24. The parent then gives the problems of the steps that were done before. The child sends them after each step.
25. `check` writes no file and changes no database. Code of the app and its plugins runs, and could.

### The target

26. The target is the database that the settings under `core` name. Its name is `<databaseName>@<databaseHost>:<databasePort>`, always with the port. Two databases behind `localhost` would otherwise have one name. A port that is set nowhere is that of the engine. The host is a name or an IP address, without a scheme or a port. One of IPv6 is written without brackets in the setting, and stands in brackets here: `desk@[::1]:5432`. The name of the database has at most 63 bytes, which both engines take. Anything else is `settings.invalid_value`, so the name is never cut and two of them never look the same.
27. `core.environment` is a new setting: `development`, `test` or `production`. It can only come from outside the app. In `app.config.json` it gives `settings.invalid_value`. If it is absent, or is another word, the target counts as `production`; `check` and `start` give `settings.invalid_value` for another word.

    It also counts as `production` if the host, the port or the name of the database comes from another place than this word. The places are the four of rule 28; a port that is set nowhere does not count. So with `development` in `.env` and a host in a variable, the word does not speak of that host.

    `databaseTls: false` does not count if the host comes from a place that wins over that of the `false`. It then means `true`, and not "not set", so a `false` from a weaker place does not count either. So `false` in `.env` is not taken for a real database whose host somebody set in a variable, and its password does not go out in plain text. A variable with `false` counts for a host from any place.
28. The settings of the target come from the places of RFC 10 rule 15, and the first that has one wins: the variables, `.env`, the file of `APP_SETTINGS_FILE`, `app.config.json`. No plugin is resolved for that, and no secret is followed. If the file is named and cannot be used, the answer is `settings.file_not_loaded`. What a command hands to its child process goes through the pipe, never as an argument or a variable: everybody on that computer can read the arguments.

    They are read once. The command connects with exactly the values that it showed, and a child process gets these instead of reading them again. So nothing can be shown that is not hit.
29. A command that deletes for good shows the name of the target and what will be lost, and the person types the name. Anything else, also "yes", gives `cli.wrong_target`.
30. Without a person, `--target` has to hold the name. If it is wrong, the answer is `cli.wrong_target` too, and does not say the right one.
31. With `--try` it shows the same, asks nothing, needs no `--target`, and changes nothing. Without a person it leaves out the name of the target, and says so.

    `migrate contract --try` shows each open migration with what becomes binding, how many records will still be filled, what is removed, and the first thing that stands in its way. A record that filling repairs breaks no rule. It takes no lease, and asks in transactions that only read, so the server refuses every change. Without `--try`, the command looks in the same way first: if nothing is open, or the oldest one cannot be finished now, nobody is asked.

### Emptying a database

32. `database reset` gives `cli.production_target` for a production target, with any options.
33. It takes the lease of RFC 19. If another run has it, the answer is `cli.busy`. `migrate contract` gives this too, in place of `migration.running`.
34. It removes the tables of every model in the journal, then those of the framework, the journal after them, and the lease at the very end. The links between tables go first. A table that was made by hand stays, and is named in the answer. If one of those has a foreign key to a table that has to go, the answer is `cli.table_in_use` before anything is removed, and names both.
35. If it was stopped, the journal still says what is left, so running it again does the rest. Without a journal there is only the lease to remove.

### Running an action

36. `--as` names a member or a service of the workspace: `member:<ID>` or `service:<name>`. `--input` names a JSON file, or `-` for standard input. A file that is not there or holds no JSON gives `cli.invalid_value`, also for `--answers`.
37. The request has the cause `command`, and its asker (RFC 23 rule 36) is the member or the service that `--as` names. So what they may not do gives `access.denied`. The history keeps the cause with the asker, and whoever shows it says "command line, for Olga", never only "Olga". A service has no token here.
38. On a production target the person has to be signed in as the one that `--as` names. Until there is a design for that, every such call gives `cli.sign_in_required`, before the workspace or the name is looked at. `member add` has no `--as`: what holds for it in production stands in RFC 38 rules 27 and 28.
39. A `risky` action gives `approval.not_available`, until S-036 is built (RFC 23 rule 44).
40. `--try` is the dry run of RFC 23.
41. `--key` gives the repeat key. Without it there is none.

### A new app

42. `create` makes the folder if it is not there. If it holds anything, the answer is `cli.folder_not_empty`, and nothing in it changes. Before anything is written, it looks at the owners, on the path without links. The folder, if it is there, has to belong to whoever runs the command. Each folder above it has to belong to them or to root. Otherwise the answer is `cli.foreign_folder`: such an owner could put another folder in its place, and the next command would install their packages. There is no option that skips this. On Windows nobody looks at owners here either (rule 3).
43. First it writes `.creating`, which is removed at the end. A folder with `.creating` counts as empty if everything else in it is a plain file or folder that `create` itself would write. That list is in the program. A link counts as something else. What is there from before is removed and made new, also `.env`, and no file is ever written through: each is opened so that it fails if the name exists.
44. It writes `package.json`, `app.config.json`, `tsconfig.json`, `.gitignore`, `.dockerignore`, `.env`, `.env.tests.json`, `compose.yaml`, the script that makes the accounts of rule 46, and the folders `schema/`, `access/`, `actions/`, `migrations/` and `tests/` with one small example. `npm test` runs the test of it, and `create` prints this command too.
    - `app.config.json` names the plugins for REST and for accounts, and the second one under `providers` for `core.auth`.
    - `.dockerignore` has the lines of `.gitignore`, and `.git/` and `.run/`. So the settings and the key of a developer do not come along into an image.
    - The role of the example reads and creates the records of the example, and no more.
    - `migrations/` has the finished first migration of the example, for the engine of `--engine`. There is no lock file, because nothing is installed yet.

    It runs no other program, and prints the commands that come next, in this order: go into the folder, install, `dev` (RFC 55). Then it says how somebody who has signed up becomes an owner: `member add --address --roles owner` (RFC 38 rule 25). The printed commands never take the program from the registry of npm if it is not installed: a package of somebody else could have its name.
45. `.env` has a random password of 32 bytes for each account of the database, a random `core.appKey` (RFC 27 rule 25), and `APP__CORE__ENVIRONMENT=development`. It is made with rights for its owner alone, and `.gitignore` names it. The host, port and name of the database stand there too (rule 27), and `COMPOSE_PROJECT_NAME` (rule 46). `DATABASE_TESTS_NAME` is the name of the database for the tests of the app, which stands in `.env.tests.json` too. So do `APP__CORE__SIGN_UP=true` and `APP__CORE__SIGN_UP_ROLE` with the role of the example (RFC 45 rule 42). They never stand in `app.config.json`: that file goes to production with the app, and would let in strangers there without anybody deciding it.
46. `compose.yaml` starts the lowest supported version of the engine, takes the passwords from `.env`, and is reachable from this computer only. It has three accounts from the start, besides that of the administrator, which has a random password of its own too: one for migrations, one for the app without any right of its own, and one for tests. It hands on only the passwords that the database needs, and never the whole `.env`. Its project has a name of its own, made of that of the folder and 8 random hexadecimal digits. This name stands in `.env` as `COMPOSE_PROJECT_NAME`, and not in `compose.yaml`: whoever writes a new `.env` gets a new, empty database with it. Otherwise the old one would keep its old passwords, and two clones on one computer would share it. Of the name of the folder, only `a` to `z`, digits and hyphens are kept, in small letters. If it then does not begin with a letter, `app-` comes first. Otherwise two apps in folders of the same name would share their data. `migrate expand` gives the account of the app what it needs (RFC 19 rule 52).

    **The account for tests** can do nothing with the data of the app. On PostgreSQL it may create databases and owns those that it made. On MariaDB it has all rights on databases whose names are `check_` and 16 more characters, as those of the kit are, and on its own empty one. It has that empty one from the start on both. The database of an app is called `helpdesk_dev`, and the empty one `helpdesk_test`. `.env.tests.json` is the list of RFC 33 rule 1 with this one server. It has the password, so it is made with rights for its owner alone, and `.gitignore` covers it with `.env.*`.

    **No database of an app has a name that begins with `check_`,** or the account for tests could read and remove it. If the name of the folder would give one, such as `check-in` or `check`, `app_` comes first in both names: `app_check_in_dev` and `app_check_in_test`. Somebody can also write another name into `.env` before the first start. So the script that makes the accounts refuses one that begins with `check_`, in capital letters too, and makes nothing. In the statements that give rights on MariaDB, `_` stands for any one character. So each `_` of a name is escaped, and 16 without that stand for the digits of the kit. A database that somebody makes by hand, such as `check_in_control`, does not fit this.
47. Every command, and whatever else loads the app through `loadApp` without giving it an environment, reads `.env` in the folder of the app, as far as rules 18 and 28 let it read anything from outside. Taken from it are only names that start with `APP__`, and those that a reference of a setting names. A variable that is already set wins. They go to the reader of settings as data, and never into the environment of the program or a child. Otherwise `NODE_OPTIONS` in a prepared `.env` would run code. `start` does not read the file if a variable or the file of `APP_SETTINGS_FILE` gives `core.environment` as `production`. `NODE_ENV` has no say.

### An app that somebody cloned

53. `env create --engine=postgres|mariadb` writes `.env` and `.env.tests.json` as `create` does, with new keys, passwords, a new port and a new name of the project. One function makes them for both commands. **Only one line is different: `APP__CORE__SIGN_UP_ROLE` is left out.** It stands there as a comment without a value, and the answer names it, in JSON as `undecided`. With `core.workspaces` `many` nothing is said of it, also not in a comment: such an app does not start with it (RFC 45 rule 43). Which role a stranger may have is known to the author of this app alone, and a role of the same name as in the example can do much more here. Until it is set, `member add` lets somebody in. The engine has to be said, because only `.env` knows it. The answer says that `docker compose up` now starts a new, empty database, and that an older one of this app is still there, untouched.
54. It never changes what is there. If one of the two names exists, also as a link, a folder or an empty file, the answer is `cli.file_exists` with this name, and neither is written. Each is opened so that it fails if the name exists. If the second cannot be written, the first is removed again. There is no option to overwrite.
55. It writes only if Git leaves both files out, and starts no Git to find out. It reads the `.gitignore` in the folder of the app, and no other. This has to be a plain file: Git does not follow a link there. **From the end upwards,** a line that covers the file has to come before any line with `!` that could take it back. `.env` and `/.env` cover the first one, `.env.*`, `/.env.*` and `.env.tests.json` the second, and `.env*` both. A line with `!` can take it back unless it has none of `*`, `?`, `[` and `\` and its last part is another name, such as `!.env.example`. For this, capital and small letters are the same, as they are for Git on macOS and Windows, so `!.ENV` takes `.env` back. Each line is taken as Git takes it: only the sign for its end and the spaces before that are left out. So ` .env` with a space in front covers nothing. Otherwise the answer is `cli.not_ignored`, with the lines to add at the end. In doubt it refuses: a wrong yes would publish the keys. It cannot see that Git still knows a file which somebody deleted only in their folder, and for such a file `.gitignore` does not count. So the answer says to look at `git status` before the next commit.
56. It runs no code of the app or a plugin, starts no program, connects to nothing, and takes no value from the environment or a file. `core.environment` is always `development`. No value stands in its answer or an error. A setting that the app or a plugin needs, that has no default and that `app.config.json` does not give, is named in the answer, and stands in `.env` as a comment with its name alone. **Those for secrets stand apart,** because the app refuses a secret that is written there itself: the file and the answer say that such a line takes `env:` and the name of another line, as `APP__CORE__APP_KEY` does. No other text of a plugin goes into the file.

### Which account, and whose app

48. `migrate expand`, `migrate contract` and `database reset` use `databaseMigrationUser` and `databaseMigrationPassword`, two new settings. If they are absent, they use those of the app. `check --all`, `action run` and `start` use those of the app, and never follow the reference of the other password.
49. `resolve`, `types`, `migrate plan` and `migrate finish` run no code of the app or a plugin, read nothing from outside, and connect to nothing. So they are safe for the app of a stranger. All others are not: `check` runs its code, and the rest also send a password to the host that the app names. `--help` of each command says so.

### What the plan says

50. `migrate plan` names each new field that has a default and no fill value, and says that the records that are there stay without one. With `--json`, this is in `result.warnings`. Somebody who reads `"default": "normal"` would otherwise expect it on every old ticket (S-023.1). It also names each role of the app or of a plugin whose grant covers a new field without naming it, and whether this role may read or change it (S-025.3).

### Types for TypeScript

51. `resolve` and `migrate plan` call `writeTypes` (RFC 46) as soon as the schema files are right: `resolve` after the lock file, and also if that was right already; `migrate plan` also if nothing changed or a yes is still missing. A mistake in the schema files leaves the old types as they are. If the types cannot be written, that is a warning, and the exit code stays the same.
52. `types` does this alone, for a build server that runs `tsc`. Its result has `written`, which is `false` if the file had this text already. Here a problem of `writeTypes` gives exit code 1. It writes no lock file and no plan. `check` and `migrate finish` write no types.

## Tables and types

No tables. In the new package `cli`, in `packages/core/`, which may use `runtime` and everything below it. Nothing may use `cli`:

```ts
export type CliCode =
  | "cli.unknown_command"
  | "cli.unknown_option"
  | "cli.invalid_value"
  | "cli.missing_value"
  | "cli.wrong_target"
  | "cli.production_target"
  | "cli.sign_in_required"
  | "cli.sign_up_first"
  | "cli.busy"
  | "cli.table_in_use"
  | "cli.folder_not_empty"
  | "cli.no_app"
  | "cli.foreign_folder"
  | "cli.internal_error";
export interface CliAnswer {
  readonly ok: boolean;
  readonly result: Json | null;
  readonly problems: readonly {
    readonly code: string;
    readonly where: readonly string[];
    readonly message: string;
    readonly fix: string;
  }[];
}
export interface Command {
  readonly name: string; // "migrate plan"
  readonly options: Readonly<
    Record<string, { readonly type: "string" | "boolean"; readonly needed?: boolean; readonly help: string }>
  >;
  readonly deletes?: true; // rules 29 to 31
  readonly child?: true; // rule 14
  run(call: CommandCall): Promise<CliAnswer>;
}
export function main(args: readonly string[]): Promise<number>; // the exit code
```

```
packages/core/cli/src/
  main.ts  options.ts  nearest.ts  answer.ts  person.ts  target.ts  child.ts
  commands/  check.ts  resolve.ts  migrate.ts  reset.ts  action.ts  create.ts  start.ts
```

## Errors

| Code                                                             | Exit | When           | What to do                                                                              |
| ---------------------------------------------------------------- | ---- | -------------- | --------------------------------------------------------------------------------------- |
| `cli.unknown_command`, `cli.unknown_option`, `cli.invalid_value` | 2    | Rules 4, 5, 36 | Use the suggested name                                                                  |
| `cli.wrong_target`                                               | 2    | Rules 29, 30   | Look at what the settings name                                                          |
| `cli.missing_value`                                              | 3    | Rule 13        | Give the named option                                                                   |
| `cli.sign_in_required`                                           | 3    | Rule 38        | Use a target for development, until signing in exists                                   |
| `cli.sign_up_first`                                              | 3    | RFC 38 rule 28 | Run the same again once this person has signed up                                       |
| `cli.production_target`                                          | 1    | Rule 32        | Nothing here. If it is a test database, say so in `core.environment`                    |
| `cli.busy`                                                       | 1    | Rule 33        | Wait for the other run                                                                  |
| `cli.table_in_use`                                               | 1    | Rule 34        | Remove the named foreign key, then run it again                                         |
| `cli.folder_not_empty`                                           | 1    | Rule 42        | Choose another folder                                                                   |
| `cli.file_exists`                                                | 1    | Rule 54        | Keep the file, or move it away yourself                                                 |
| `cli.not_ignored`                                                | 1    | Rule 55        | Add the named lines at the end of `.gitignore`                                          |
| `cli.no_app`                                                     | 2    | Rule 3         | Go into the folder of the app, or name it with `--app`                                  |
| `cli.foreign_folder`                                             | 2    | Rules 3, 42    | Look whose folder it is, then name it with `--app`. For `create`, choose another folder |
| `cli.internal_error`                                             | 1    | Rule 15        | Report it                                                                               |

All problems of the RFCs that a command rests on: 1, except rule 8.

## Security and tenancy

- **Whoever has the password of the database can do all this without these commands.** The questions protect against mistakes, not against people.
- **An agent at the terminal** can pass `--target` too. No answer tells it the name, but the settings of the app do. This guards against a slip, not against an agent that looks it up.
- **An app from a stranger** can take a password without any code: its configuration names a host, and a reference to any variable or file of the computer. Rule 49 says which commands are safe for it.
- **`check` runs code.** On a build server that has passwords, do not check a change that somebody outside proposed.
- **`action run` gives no more rights** than those of the one that it is for. Anybody with the database's password can name anybody, so the history says "command line".
- **No secret in an answer:** rules 14, 15 and 18. Problems never hold a value from a secret (RFC 10).
- **Workspaces:** `action run` names one. The other commands work on the whole database.
- **In a container** over a folder of somebody else, root is refused as everybody is. The guide says to name the folder there: `--app .`.

## Changes to other RFCs

- **RFC 20 rule 28:** `databaseMigrationUser` and `databaseMigrationPassword` take the place of `databaseAppUser`: the account of the app is `databaseUser`, everywhere.
- **RFC 10 and 20:** `core.environment` (rule 27), `.env` for a command (rule 28), and where each value came from, and `outside: false` in `LoadOptions` and `prepareApp`. `prepareApp` also takes `onStep` and `onLoad` for rules 23 and 24.
- **RFC 19:** `database` gets `resetDatabase(options)` for rules 33 to 35.
- **RFC 23:** the asker of a service has no `token` if the cause is `command`. Rule 40 also looks for the answer after `database.outcome_unknown`.
- **RFC 25:** an entry of the history has its `cause`, and so has `causedBy`: a job that came from the command line says so.

## What we did not choose, and why

| Alternative                           | Why not                                                                                                 |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| A package for commands and options    | More comfort for help texts. But `parseArgs` does what is needed, and each dependency reaches every app |
| Passing on what a plugin prints       | It helps somebody who looks for a fault. But then a password can get into the log of a build server     |
| A limit of time inside the process    | Simpler. But a loop without an end never lets a timer run                                               |
| `--yes` for everything                | Shorter. But it does not say which database is meant, and S-032.4 rules it out                          |
| The name of the target in the refusal | Kind to the reader. But an agent would copy it into its next try                                        |

## Left out

- Commands for the operator: taking away a wrong value or limit, and the link for the first person (S-046.2, S-056, S-057.5). They come with the designs of these, and with the state of the app (S-072). They take the target from rule 28, so they work while a plugin fails or another value is missing, and they run no code of a plugin.
- Loading test data, tests, and commands of plugins.
- The 3 and 5 minutes of S-032.5: they wait for Q-DEV-5.
- Signing in from the command line, and naming a member by address in place of the ID.
- Building all migrations on an empty database in `check --all`.

## How to test it

| Rules         | Test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 to 5        | Each command with a letter wrong, an option twice, an option of another command                                                                                                                                                                                                                                                                                                                                                                                                               |
| 6 to 8        | Each code with its exit code. Two at once: the first of rule 7                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 9 to 16       | A plugin that writes to both outputs, throws an error with the password, ends the process: one JSON object, and the password nowhere. Without a terminal, each command that asks: 3 within 1 second                                                                                                                                                                                                                                                                                           |
| 17 to 25      | The three mistakes of S-032.1 at once. A wrong secret outside, with and without `--all`. A plugin with an endless loop, in a container. All files of the app before and after: the same                                                                                                                                                                                                                                                                                                       |
| 3, 43, 47, 49 | A prepared folder: `app.config.json` of another user, a link named `package.json`, an `.env` with `NODE_OPTIONS` and with a known password, a reference to `DEPLOY_TOKEN` beside a strange host. `resolve`, `plan` and `finish` open no connection and no file outside                                                                                                                                                                                                                        |
| 26, 27, 48    | The word in `.env` and the host in a variable: production, and encrypted, also with `databaseTls: false` in `.env`. That `false` in a variable and the host in `.env`: not encrypted. One name in `app.config.json` and another in the file of `APP_SETTINGS_FILE`: the second is shown and hit, also if the file changes while the question stands. Two ports. A name with an escape character. Without a person, `--try` does not say the name. `action run` never opens the other password |
| 26 to 31      | The setting absent, wrong, and in `app.config.json`. "yes" typed. A wrong `--target`: the right name is not in the answer                                                                                                                                                                                                                                                                                                                                                                     |
| 32 to 35      | On both databases: stopped after each table, then again. Two at once. A table made by hand                                                                                                                                                                                                                                                                                                                                                                                                    |
| 36 to 41      | A member without the right. A risky action. A production target with a member who does not exist: the same answer as with one who does                                                                                                                                                                                                                                                                                                                                                        |
| 42 to 47      | Stopped after each file, then again. A folder with one file more. Two new apps have different passwords                                                                                                                                                                                                                                                                                                                                                                                       |
| 42, 46        | A folder above that belongs to somebody else, also behind a link. A folder named `1 Büro`, and two of the same name: each `compose.yaml` starts, with data of its own                                                                                                                                                                                                                                                                                                                         |
| 46            | On both databases, the app `check-in`: its account for tests makes and removes a database of the kit, and is refused at the database of the app. A name `Check_x` in `.env`: the script makes nothing                                                                                                                                                                                                                                                                                         |
| 53, 55        | A `.gitignore` that is a link, one with `!.ENV` below `.env`, one with a space in front of `.env`: refused, and no file is there. An app with a role `agent` of its own: the new `.env` gives it to nobody                                                                                                                                                                                                                                                                                    |
| 51, 52        | A schema file with a mistake: the old types stay. `migrate plan` while a yes is missing writes them. `types` twice: `written` is `false`                                                                                                                                                                                                                                                                                                                                                      |
| 50            | A new field with a default, with and without a fill value                                                                                                                                                                                                                                                                                                                                                                                                                                     |

**Tried so far:** rule 23 with Node.js 26.15.1 on Linux. A child wrote a name with `writeSync` to a fourth pipe and then went into an endless loop. The parent had the name, and `SIGKILL` ended the child. Nothing else was run yet.

## Changes

- 2026-12-23, by RFC 37: the commands `api accept` and `api describe`.
- 2026-12-23, by RFC 30: the command `state`, and `.run/` in the `.gitignore` of a new app.
- 2026-12-23, after the reviews: the example has the port, rules 23, 27, 28, 34 and 36 say more, and RFC 10, 19 and 20 have what this one adds to them.
- 2026-12-23, rule 50: a new field that a role gets without anybody deciding it.
- 2026-12-23, rule 20: `migrations` can be among what was not checked (RFC 20 rule 30).
- 2026-12-23, rule 1: the commands for members and tokens (RFC 38 and 39).
- 2026-12-23, rule 27: from where `databaseTls: false` counts. Rule 47: who reads `.env`, now that `start` comes before the other commands.
- 2026-12-23, rule 27: a `databaseTls: false` that does not count means `true`.
- 2026-12-23, by RFC 50, rule 1: `--name` for a new member.
- 2026-12-23, by RFC 51: the command `mail test`.
- 2026-12-24, rule 3: `cli.no_app`, and whose folders and links count. Without an app, the program went on with the present folder, and could load one that was put there after the look. An image gives its files to root.
- 2026-12-24, rules 18, 20 and 26: the text of an error, the secrets that nobody looked for, and which names a host and a database can have.
- 2026-12-24, rules 1, 44, 49, 51 and 52: what a new app has, the commands that come next, and the types. Until now nobody could use the types before the first start.
- 2026-12-24, rules 42 and 46: a new app in or below a folder of somebody else, and two apps with the same name.
- 2026-12-24, rules 20, 42, 46, 51 and 52: `notFollowed` in the example, owners on Windows, and how to test the new rules.
- 2026-12-24, by S-089, rules 44 and 45: whoever signs up in a new app can use it at once, and one command makes them its owner.
- 2026-12-24, by RFC 54, rule 2: `start --json`.
- 2026-12-24, by RFC 55, rules 1 and 44: `dev`. A new app needs one command, and no longer four.
- 2026-12-25, by RFC 63, rule 2: `key new tokens`. Its `--old-ends=now` asks a person for a yes, and takes `--target` otherwise (rule 30).
- 2026-12-25, by RFC 35, rule 2: `workspace create`.
- 2026-12-26, rules 2, 44 to 46 and 53 to 56: a new app comes with a test and an account for it, and `env create` for an app that somebody cloned. The name of the project stands in `.env`, so new passwords come with a new database.
- 2026-12-26, rules 45 and 56: the name of the database for tests, and how a secret that is missing is written. "Write the value" would have led to an app that does not start.
- 2026-12-26, rules 44 and 53: `.dockerignore`, and what `env create` says of the role in an app with many companies.
- 2026-12-26, by RFC 38, rule 38: `member add` in production, and `cli.sign_up_first`.
- 2026-12-26, by RFC 43, rule 2: `jobs` and `jobs retry`.
- 2026-12-26, rule 31, from building `migrate contract`: what `--try` shows, and when nobody is asked.
- 2026-12-26, by RFC 30, rule 2: `state`.

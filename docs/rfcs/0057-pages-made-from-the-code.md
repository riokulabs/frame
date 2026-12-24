# RFC 57: Pages made from the code

Status: accepted

Stories: S-105.1 to S-105.5

Decisions used: DEV-01, CON-02, CON-16, DEV-09, DEV-10, EVO-02

Decisions added or changed: none

## Summary

One command makes the pages in which everything can be looked up: names, commands, settings, error codes and log events. They stand in Git beside the code. The check makes them again in memory and fails if one differs.

The sentences stand in the code, beside what they describe. So a change of the code and the change of its page are one pull request, and the page cannot be old.

Error codes get a catalog in each package that gives them. The type of a code comes from its catalog, so a code that is not listed does not compile.

Pages by hand teach and explain. The check follows their links and wants a test for each of their code blocks.

## Example

Nora adds a command that can fail in a new way. In `packages/core/cli/src/error-codes.ts` she writes:

```ts
import type { ErrorCatalog } from "@unpublished/contracts";

export const errorCodes = {
  "cli.no_app": {
    what: "No folder from here upwards holds an app.",
    fix: 'Go into the folder of the app, or name it with "--app".',
  },
  "cli.too_old": {},
} as const satisfies ErrorCatalog;

export type CliCode = keyof typeof errorCodes;
```

```
$ node --run check
FAILED reference (1.1 s)
docs/reference/errors.md is not what the code says.
To fix it: run "node --run docs". It makes all of them again.
packages/core/cli/src/error-codes.ts: "cli.too_old" is new and has no sentence. Write "what" and "fix".
```

She writes the sentence and runs `node --run docs`. In `errors.md` stands:

```md
### `cli.too_old`

What happened: The app was made for an older version of this program.

What to do: Run "fw types", and then "fw check".
```

## Rules

### Which pages there are

1. A page by hand is `docs/start.md`, a page in `docs/guides/`, or one of `request.md`, `saving.md`, `access.md`, `migrations.md` and `plugins.md` in `docs/how-it-works/`. The plan, the specs and the RFCs are neither kind.
2. A generated page is a file in `docs/reference/`: `packages/<name>.md` for each of our packages, `commands.md`, `settings.md`, `errors.md` and `log-events.md`. No other file may stand in that folder.
3. A package is public if it stands in `packages/public/`.
4. `docs/start.md` links to every page of both kinds itself.
5. In `docs/start.md`, the pages of packages that are not public stand under the heading "Can change at any time", and no other link stands there.
6. What is not built stands on a page in `docs/how-it-works/` under the heading "Not there yet". Whoever reviews the page decides that.

### Making them

7. `node --run docs` builds the packages as `node --run build` does, and then makes all generated pages.
8. It makes every page in memory first. If anything is wrong, it writes none. A name without a sentence is not wrong for this: its page is written by rule 23, and the check fails by rule 33.
9. It then writes each page that differs, and removes each page in `docs/reference/` that belongs to nothing any more. A run that was stopped halfway is mended by the next one, because each run compares every page.
10. It touches no other file but the list of rule 34. A file in `docs/reference/` without the first line of rule 11 is not its own: if it has the name of a page, it is written again, and otherwise the command names it and makes no page.
11. The first line of each generated page says that it is made from the code, and by which command.
12. The order on a page is that of the characters' numbers, never that of a language. Lines end with a line feed. No page holds a date, a version, a user or a path outside the repository.

### What an entry says

13. The page of a package has an entry for each name that `exports` in its `package.json` offers. With more than one address, such as `.` and `./react`, each has a heading of its own. A package that offers nothing has a page that says so.
14. The compiler reads the names from the built types, so a name that is passed on from another of our packages has its full entry in each package that offers it. For one from an installed package, the entry names that package in place of the code.
15. An entry has the name as its heading, then its sentence, then its declaration as it stands in the built types, with the comments of its fields. The sentence is the comment before the declaration, up to its first tag. A name that is a type and a value has one entry with both.
16. The page of a package that is not public begins with: "This package can change at any time. No release promises any name here."
17. `commands.md` has an entry for each command of the program, with the texts and options of its `--help`. Both come from the same function, so neither can say more than the other.
18. `settings.md` has an entry for each setting of the framework and of the plugins in `packages/plugins/`: its sentence from `description`, type, default, limits, whether it is needed, whether it is a secret, and the variable that `variableOf` gives (RFC 10 rule 14).
19. For a setting that no variable can give (`onlyInConfig`), it says so in place of the variable. For one that only a variable or a file outside the app can give (`core.environment`, `core.proxies`), it says that too.
20. A default, a limit or a need of a framework setting that holds only in some case stands in one table, `cases`, beside the settings: the setting, the case in words, and the default, the only values that are allowed, or `needed`. So `core.host` has a row for development with its default and its three hosts, and one for production where it is needed. The code that applies a default or a limit reads it from there. The entry shows every row of its setting. A test tries each row.
21. A secret has no default. Its entry says that its value is a reference and never the secret itself, and shows `env:<name of a variable>` and `file:<full path>`.
22. `log-events.md` has an entry for each event of `events.ts` (RFC 30 rule 10): its level, its sentence from `about`, and each value with its type or its list of words.
23. An entry without a sentence says "Not described yet" in its place.
24. An entry that holds on one of the two databases alone says so in its sentence.

### Error codes

25. Each package that gives an error code has a catalog, `src/error-codes.ts`. A code has one line there: `what`, `fix`, and where they apply `caller`, `causes` and `inLog`. Our own plugins have one too. The type of a package's codes is made from its catalog.
26. `caller: true` marks a code that whoever sends a request can get. These stand in the catalog of `contracts` alone. `fixOf` (RFC 23 rule 55) gives their `fix` and nothing for any other code, so the answer and the entry say the same. For `action.refused` it gives nothing either, because the message of the answer says all.
27. A code is described if it has both `what` and `fix`. With one of them alone, the check fails.
28. `errors.md` has one entry for each code of all catalogs. The same code in two catalogs makes the check fail.
29. The entry of a code with `caller` has the HTTP status that `statusOf` gives (RFC 36 rule 33). No other entry has one. A code with `caller` for which `statusOf` answers another code makes the check fail.
30. `causes` lists at least two causes that give the same answer on purpose. The entry lists them all and says: "The answer does not say which of these it was." With `inLog`, it adds: "The log of the server says which." It names no other way to tell them apart.
31. Every text in the code of a package that has the form of a code (CON-16), and begins with an area that a catalog has, must be a code of a catalog, an event of the log, or a line of `scripts/docs/no-codes.json` with the reason why it is none. So nobody gives a code that is not listed. The same holds for a text of that form with any area where it stands as `code` in an object, or goes first into the constructor of a class whose name ends with `Error`.

### Names without a sentence

32. A name needs a sentence if it is offered by a public package, or is a command, an option, a setting, an error code or a log event. A name of another package may be without one.
33. A new or renamed one without a sentence makes the check fail, which names it and its file.
34. The names that had none when this began stand in `scripts/docs/not-described.json`, in one list for each kind: `packages`, `commands`, `settings`, `errors` and `log-events`. They pass.
35. Each of the five lists only gets shorter. A line that the list of its kind does not have at the commit where the branch left `main` makes the check fail. If that commit has no list of this kind yet, all its lines pass: the pull request that first makes the page of a kind writes them down. An empty list stays there. If the commit cannot be found, the check fails and says to fetch `main`.
36. A line whose name has a sentence now, or is gone, makes the check fail like an old page, and `node --run docs` removes it. So a name that loses its sentence later is a new one.

### Texts from the code

37. A declaration stands in a code block whose fence is longer than any row of backticks in it.
38. A name, a type, a default, a limit, a word of a list and a variable stand in backticks, also in a heading: more of them than any row in the text has.
39. A sentence, or the help of a command or an option, becomes one line, with a space for each row of white space.
40. If that line holds `@`, `#`, `$`, `www.`, or a colon before anything but a space or the end, it stands in a code block like a declaration. GitHub makes a link, a formula or a picture of these even behind a backslash. In every other line, a backslash stands before each `\`, `` ` ``, `*`, `_`, `~`, `[`, `]`, `<`, `>`, `&`, `|` and `!`, before a `-`, `+` or `=` at its beginning, and before a `.` or `)` that follows digits at its beginning.

### Nothing private

41. Only what Git knows gets into a page: packages whose `package.json` it knows, and the files that they import.
42. If a file that Git knows imports one of our repository that Git does not know, the command names the first and makes no page. The folders `dist` and `node_modules` are not looked at for this.
43. What reads the packages is a process of its own. Of the variables it gets `PATH` alone, and its working folder is a new, empty one. It loads the packages for their data and starts no app, no server and no database.
44. An error that nobody expected is shown by its name and its places in the repository, without its message.

### The check

45. `reference` is a step of `node --run check`, after the build. It makes the pages in memory and changes no file.
46. It names in one run every generated page that is missing, differs or belongs to nothing, and `node --run docs`.
47. On a page by hand and on a generated one, a link to this repository is relative and leads to a file that Git knows. If it names a heading, the file has that heading, with the address that GitHub gives it. Otherwise the check fails and names the page and the link.
48. On a page by hand, a link has the form `[text](target)`. The check refuses HTML, other forms of links, and an address on the web that leads to a file of this repository.
49. On `docs/start.md` and in `docs/how-it-works/`, the first text in backticks that is exactly the name of an entry is a link to an entry of that name.
50. A test file follows a page by calling `followPage` with its path. If it follows a part alone, it names the headings, with `only` or `except`, such as a last step that runs in a container. Each block that it gives has to be used: compared as a whole, or run. A block of this part that was not used by the end of the file fails that file.
51. The check reads these calls, whose path and headings are texts in the code. It fails for a heading with a code block that no test file follows, or that two follow, and for a call that names a page or a heading that is not there. It also fails for a block without a language or one that is made by spaces alone.
52. The step takes less than 5 seconds.

## Tables and types

No tables of the database.

```ts
// contracts
export interface ErrorEntry {
  /** What happened, for every cause. */
  readonly what?: string;
  /** What to do about it. */
  readonly fix?: string;
  /** Whoever sends a request can get it. */
  readonly caller?: true;
  /** Those that give the same answer on purpose. */
  readonly causes?: readonly [string, string, ...string[]];
  /** The log of the server has the cause. */
  readonly inLog?: true;
}
export type ErrorCatalog = Readonly<Record<string, ErrorEntry>>;

// kernel, for the settings of the framework alone
export interface SettingCase {
  readonly setting: string;
  /** Such as "in development", or "if the app has a collection". */
  readonly when: string;
  readonly default?: SettingValue;
  /** No other value is allowed then. */
  readonly only?: readonly SettingValue[];
  readonly needed?: true;
}

// runtime, events.ts
export interface LogEvent {
  readonly level: "error" | "warn" | "info";
  /** What happened, in one sentence. Absent only for an event of the list of rule 34. */
  readonly about?: string;
  readonly values?: Readonly<Record<string, ValueType>>;
}
```

```
scripts/docs/          docs.ts  names.ts  entries.ts  text.ts  links.ts
                       not-described.json  no-codes.json
tests/support/         guide.ts (followPage)
docs/start.md
docs/how-it-works/     request.md  saving.md  access.md  migrations.md  plugins.md
docs/reference/        commands.md  settings.md  errors.md  log-events.md  packages/<name>.md
```

## Errors

These are messages of the check and of the command, not error codes: both are for this repository and are not shipped. Each names the file and says how to fix it. The exit code is 1.

| When                                             | What the message names                           |
| ------------------------------------------------ | ------------------------------------------------ |
| A page is missing, differs or belongs to nothing | Each page, and `node --run docs`                 |
| A name needs a sentence                          | The name and the file where it goes              |
| A code is in no catalog, or in two               | The code and each file                           |
| A line was added to the list of old names        | The line                                         |
| A link leads nowhere                             | The page and the link                            |
| No test uses a code block                        | The page and the first line of the block         |
| A file builds on one that Git does not know      | The file that Git knows, and never the other one |

## Security and tenancy

- **Private files and values:** rules 41 to 44. A plugin of one's own beside ours has no page, and a variable or `.env` cannot reach the process that reads the packages.
- **Text that shapes a page:** rules 37 to 40. They hold for texts of our own plugins too.
- **An answer that hides something:** rule 30. The entry gives the causes, which are public in the code, and no way to find out which it was.
- **What a machine cannot see:** whether a sentence is right or says something private. The pages are part of the pull request, so whoever reviews it reads them.
- **Workspaces:** the pages hold nothing of an app.

## What we did not choose, and why

| Alternative                                       | Why not                                                                                                                               |
| ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| TypeDoc 0.28 (Apache-2.0)                         | It works with TypeScript up to 6.0, and this repository uses 7.0. It would bring a second compiler, and knows no commands or settings |
| API Extractor 7.61 (MIT)                          | The same: it brings TypeScript 6.0.3 of its own. It covers the names of packages alone                                                |
| Pages that are not in Git, made at a release      | A reviewer would not see what a change does to them, and there is no website yet                                                      |
| Sentences in Markdown files beside the code       | A second place to forget. A comment also shows in the editor of whoever uses the name                                                 |
| One catalog for all error codes                   | DEV-09: each package brings its own. And the lowest package would have to know the codes of all others                                |
| Finding all codes in the code, without a catalog  | It finds no sentence, no cause, and no code that is put together                                                                      |
| A backslash before every sign, and no code blocks | Tried on GitHub: `@name`, `#1`, `$x$`, `:smile:` and an address of mail are still changed                                             |

The compiler offers what rule 14 needs under `typescript/unstable`. The checks use it already. If a new version changes it, one file changes, `names.ts`.

## Not in this design

- A website and its search, and pages inside the packages.
- Pages about the code of an app, and about plugins of others.
- The description of an app over REST (RFC 37). The last criterion of S-105.4 waits for it.
- Links from the six guides to entries.

## How to test it

| Story   | Rules                     | Test                                                                                                                                                                                                                                                                                                                         |
| ------- | ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S-105.1 | 1 to 6, 13 to 24          | A small repository of the test with a public package, a private one, a name passed on, a type and value of one name, and a function with two forms: its pages compared whole. The real `--help` of each command against its entry                                                                                            |
| S-105.1 | 20                        | Each row of `cases`: the settings are read with that case and without it, and with a value that `only` does not have                                                                                                                                                                                                                                                     |
| S-105.2 | 25 to 31                  | A code in two catalogs, in none, with `what` alone, with a new area, and one with causes. For each code with `caller`: the answer over HTTP has the same sentence and status                                                                                                                                                 |
| S-105.3 | 7 to 12, 32 to 36, 45, 46 | A page edited, removed, and one too many, all three at once: one run names them. A file of somebody in `docs/reference/`: it is still there. The command ended after each file it writes, then run again. A name that gets a sentence and loses it. A second kind that comes later, with its old names                                                                           |
| S-105.4 | 47 to 51                  | A link to a missing file, a missing heading, and a second heading of the same name. A block that no test uses. A page in two parts, one part in a container: right, with one heading in both, and with one in neither. A first mention without a link                                                                                                                                                                                |
| S-105.5 | 37 to 44                  | **(S)** Two copies of the repository, in folders with other names and with other variables: the same bytes. Marked values in the variables, `.env` and a settings file, also when the command fails: no mark anywhere. A plugin that Git does not know, alone and imported by a known file. In a container without a network |
| S-105.5 | 37 to 40                  | **(S)** Every sign of ASCII, HTML, a link, a picture, a table, a fence, a formula, `@name` and `#1` in each kind of text: what a reader of Markdown makes of it is the text again, and nothing else                                                                                                                          |

**Tried so far,** with TypeScript 7.0.2: the names, sentences and declarations of all 19 packages, 680 names, were read from the built types in 0.3 seconds. 379 have no sentence, 96 of them in the public packages. What GitHub makes of the signs in rule 40.

**Slices,** in this order: (1) names of packages with rules 7 to 16, 23, 32 to 46; (2) commands, settings and log events; (3) error codes; (4) links and code blocks of pages by hand, with `docs/start.md`; (5) the five pages, one slice each.

## Changes

None.

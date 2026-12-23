# ADR 0001: An app's configuration is a JSON file that is read and never run

Status: accepted, 2026-12-22

Register ID: FND-21 (new, Agreed)

Replaces: nothing. FND-07 stays as it is; its page named the file `app.config.ts` until now.

## What made us decide

The configuration was planned as `app.config.ts`, "data only". But a `.ts` file is code, and reading it runs it. Four things follow:

- Whoever only looks at a stranger's app runs that stranger's file.
- The file can load a plugin before anything about that plugin was checked.
- It can wait for ever, or never give control back.
- Its own error can print a password.

## Options

| Option                                              | For                                                                                                                       | Real cost                                                                                                                                                                       |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `app.config.json`, read as text (chosen)            | None of the four can happen, without any guard. A tool, a command or an AI agent can change the file without parsing code | No comments. No types from TypeScript: an editor needs a JSON Schema, which somebody has to make. A repeated value cannot be computed. Most tools that developers know use code |
| `app.config.ts`, kept from loading plugins          | Known from other tools. Comments and types                                                                                | A guard for each of the four, and one gap stays: a file that reads a plugin's code as text and runs it cannot be stopped                                                        |
| `app.config.ts` that a tool turns into JSON to save | Comments and types for the author, plain data for everyone else                                                           | Two files that can differ. The tool runs the code again, so the first problem only moves to whoever starts the tool                                                             |
| JSON with comments, or YAML                         | Comments, and no code                                                                                                     | A second reader beside the one for schema files, with its own rules and gaps. YAML has several ways to read one text                                                            |

## Decision

The configuration of an app is the file `app.config.json` in the app's folder. It is read as text and never run. What differs between servers does not belong
in it (FND-07).

It is the same reason for which schema files are JSON (DAT-03).

## What this affects

FND-21 depends on FND-07. Nothing depends on FND-21 in the register yet. RFC 9 follows it.

| Decision | Still holds? | Why                                                                                                       |
| -------- | ------------ | --------------------------------------------------------------------------------------------------------- |
| FND-07   | Yes          | It says that structure lives in Git and values come from outside. It does not say which form the file has |
| FND-11   | Yes          | Startup still reads and checks the configuration first. That step can no longer run code or wait          |
| FND-02   | Yes          | Web, worker and migrate read the same file                                                                |

## What would change our mind

- In the three sample apps, developers keep a second file with comments beside the configuration, or generate the configuration with a script of their own.
- The file of a sample app grows above about 300 lines, mostly by repeating values.

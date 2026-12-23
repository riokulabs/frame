# Text from outside, and reserved names

Two rules that every spec and RFC needs. A document refers to this page ("Text and names: as in the shared rules, except ...") and writes down only what differs, with the reason. Follows OPS-07, SHR-05 and FND-05.

## Text from outside

**Text from outside** is every text that the framework's own code does not contain. People forget these: names and keys, names of files and folders, versions, addresses, the message of an error that somebody else threw, the message of a parser, a driver or the system, and what another process prints.

An **output** is every error, also in the answer to a request, every report, every log line, and every message of a command. What somebody asked to read, such as a record, is none: for that, only rules 3, 7 and 8 hold.

1. **One line, visible.** In an output, text from outside is written as in RFC 8 rules 38 and 39: never a line break, a code that changes a terminal, or an invisible character. A path is written part by part, so that a long folder does not hide the name of the file.
2. **It is clear whose words they are.** The message of somebody else's error stands behind its source, such as `survey says:` (RFC 9 rule 46).
3. **A secret is in no output, and in nothing that somebody asked to read,** nor is a part of it, its length, or anything calculated from it. That also holds for a value that was refused, because people paste a token into the wrong place.
4. **A value is shown only from files that are published or reviewed as they are.** The table says which. A source that it does not name is treated like the input of a request. **The rights of the reader come first:** an error never names a record or a field that they may not see (S-025), whatever the table allows.

   | Where the text comes from                                           | Its name                      | Its value                                                                                                           |
   | ------------------------------------------------------------------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------- |
   | A schema file, a manifest, a definition of an action, the lock file | Shown                         | Shown                                                                                                               |
   | `app.config.json`                                                   | Shown                         | Only the name of a package or a collection, once the form of the file was found right. Anything else may be a token |
   | A setting, from any place                                           | Shown                         | Never, except a valid reference such as `env:SMTP_PASSWORD`                                                         |
   | The input of a request                                              | Shown, at most 100 characters | Never                                                                                                               |
   | What a provider gives or prints while it is checked (RFC 12)        | Shown                         | Shown                                                                                                               |
   | A record                                                            | The field and the ID          | Never                                                                                                               |

5. **A file that cannot be read as JSON** gives its name, the line, perhaps the column, and nothing of what it holds. The message of a parser often repeats the text, so it is never passed on.
6. **The message of an error that somebody else threw** can hold anything: a password, a query, the name of a customer. Where it may stand depends on who reads it:

   | Output                                                               | What it shows of such an error                                        |
   | -------------------------------------------------------------------- | --------------------------------------------------------------------- |
   | The report of loading, starting, stopping, checking or ending an app | Message and place, by rules 1 and 2 (RFC 11 rules 26 to 30)           |
   | The log while the app works                                          | The error's own code, and the place (RFC 11 rule 26). Not the message |
   | An answer to a request                                               | Nothing. A code of the framework and the number of the log entry      |

   The error's own code, such as `ECONNREFUSED` or `23505`, is shown only if it matches `^[A-Za-z0-9_]{1,40}$`. Further properties of the error, such as `detail` of a database driver, are never shown.

7. **A page or a mail** shows text from outside as text, never as HTML.
8. **A command that prints records** shows them as they are, with letters of every language. Only characters that control the terminal, change the direction of writing or are invisible are made visible.

**What this cannot stop:** a plugin runs in the same process and can write a secret into its own log line or message (FND-05). A secret typed behind `env:` is shown if it is written like a name (RFC 10). An error that nobody caught ends the app, and that report shows its message, also where report and log go to the same place (RFC 11). The report of a start is for the person who runs the app, and whoever passes it on should read it first.

## Reserved names

A name is refused as reserved only if it stands here. A document that needs another one adds it here in the same PR.

| What gets the name                                           | Reserved                                                                                                                              | Because                                                                                                            |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Collection, its plural                                       | `sys`, `core`, everything that starts with `sys_`                                                                                     | Tables and collections of the framework                                                                            |
| Field of a collection, or of an action's input or output     | `id`, `version`, `createdAt`, `createdBy`, `updatedAt`, `updatedBy`, `workspace`, `workspaceId`, `editVersion`, `expectedEditVersion` | Every record has them, or every action accepts them. RFC 14 rule 6 says where an action may use `id` and `version` |
| Transition, action of one's own                              | `create`, `read`, `update`, `delete`, `restore`                                                                                       | They name the rights to every collection                                                                           |
| Event                                                        | `created`, `updated`, `deleted`, `restored`                                                                                           | The framework emits them                                                                                           |
| Key of a plugin                                              | `sys`, `core`, `app`                                                                                                                  | They stand for the framework and for the app                                                                       |
| Collection, field, state, transition, action, event, setting | `constructor`, `hasOwnProperty`, `isPrototypeOf`, `propertyIsEnumerable`, `prototype`, `toLocaleString`, `toString`, `valueOf`        | Every JavaScript object already has them                                                                           |

- **A name with a dot:** the part behind the dot is checked like a name of its own, so `csat.constructor` and `csat.sys_log` are refused too. The part before it is checked as the key of a plugin.
- **A reserved name gives one problem for each place where it stands,** and its text says that the name is reserved. The code is the one that the document for this kind of name gives, such as `schema.reserved_name`. If something else has the name already, it can be another one (RFC 14 rule 21).
- **A name is an own entry.** Where a name from outside is looked up, only what was put there counts, never what every JavaScript object has (RFC 8 rule 49). This also covers names that are not in the table, such as the key of a plugin or `__proto__`.
- **A role** needs no entry: one with a dot belongs to the plugin or the part of the framework before the dot (RFC 14 rule 11).
- **Not reserved:** the options of an enum, because they are values. Words of SQL such as `order` and `group`, because every name is quoted (DAT-45).

S-020, S-022 and RFC 13 rule 18 repeat a part of this list. If they differ, this page is right and they are corrected.

## Affects

- Every spec and RFC with an error, a report, a log line or a name that somebody chooses.
- OPS-07: the log takes the fields of rule 6 and no message of somebody else's error.

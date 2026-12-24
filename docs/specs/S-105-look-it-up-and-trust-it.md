# S-105: Look it up, and trust what it says

Status: accepted

Decisions used: DEV-01, CON-02, CON-16 (Agreed); DEV-09, DEV-10, EVO-02 (Recommended)

## Purpose

Tom has finished the first guide and wants something that it did not show. Today he has to read the code. Nora writes plugins, or changes
the framework itself, and wants to know how it works inside.

They get two kinds of page. A page **by hand** teaches or explains. A **generated** page is made from the code, so that everything can
be looked up. An **entry** is what a generated page says about one name. A **public package** is one whose names EVO-02 promises to keep:
`sdk`, `testing` and, once it is there, `client`. Every other package is not, also one of our own plugins.

- **By hand:** one start page; the six guides that are there; and five pages on how it works: a request's way, saving, access, migrations
  and plugins.
- **Generated:** what each package offers, such as functions and types; commands and their options; settings of the framework and of its
  own plugins; error codes; log events.

## Stories

### S-105.1: Find what I can use

As an app developer, I can look up every name, so that I need not read the code.

Acceptance criteria:

- Given the start page, when I follow links, then I reach each page of both kinds in at most two steps
- Given a name that a package offers, when I open the page of that package, then its entry shows the name, how it is written in code, and its
  sentence: what it is for
- Given a package that is not public, when I open its page, then the first lines say that it can change at any time, also where a guide
  still uses it. The start page lists these pages apart from the others
- Given a command, when I read its entry, then it has the same options and texts as the command's own help
- Given a setting, when I read its entry, then I see its type, its default, its limits, whether it is needed, whether it is a secret, and the
  name of its variable in the environment, or that it cannot come from there, and its sentence
- Given a setting whose default, limits or need depend on something, such as development or production, when I read its entry, then it gives
  each case. So `core.host` has a default in development, and is needed in production
- Given a log event, when I read its entry, then I see its level, its values with their types, and its sentence: what happened
- Given any name that may be without a sentence (S-105.3) and is, when I read its entry, then it says "Not described yet"

### S-105.2: Know what to do about an error

As an operator, I can look up a code that I found in a log, so that I need not ask whoever wrote the app.

Acceptance criteria:

- Given any code that the framework or one of its own plugins can give, when I look for it, then exactly one entry has it. It says what
  happened, what to do, and the HTTP status if it has one. Only an old code without a sentence says "Not described yet" in place of the first two
- Given a code whose answer over HTTP says what to do, when I read its entry, then it says the same
- Given a code that is the same for several causes on purpose, such as hidden and absent, or a wrong password and an unknown address, when I
  read its entry, then it names all of them, and says that the answer does not tell which it was. If the log of the server has the cause, the
  entry says so. It names no other way to find out

### S-105.3: Trust a generated page

As an app developer, I can rely on these pages, so that I do not try what is no longer there.

Acceptance criteria:

- Given a change to the code that changes an entry, when the check runs and the page was not made again, then it fails. One run names
  every such page, and the one command that makes all of them again
- Given a generated page that was edited by hand, is missing, or belongs to nothing any more, when the check runs, then it fails in the same way
- Given that command was stopped halfway, when it runs again, then the pages are as if it had not been stopped. It never
  changes a page by hand, and the check changes no page at all
- Given a new or renamed name without a sentence, when the check runs, then it fails and names it. This holds for the public
  packages, and for all commands, options, settings, error codes and log events
- Given an old name, which had no sentence when this began, when the check runs, then it passes. An old name that got its sentence and
  loses it again counts as new

### S-105.4: Understand how it works

As an app developer, I can read how a part works, so that I can explain what my app does.

Acceptance criteria:

- Given one of the five pages on how it works, when I read it, then it says only what the code does today. What is not built stands under a
  heading of its own
- Given a code block on a page by hand, when no test follows it, then the check fails
- Given the start page or one of the five, when it names something with an entry and I follow the first mention, then I come to that entry
- Given a link from any of these pages to a page or heading of this repository that is not there, when the check runs, then it fails, and
  names the page and the link
- Given my running app with REST, when I do what the guide on REST says, then I get the description of my own collections and actions

### S-105.5: Publish nothing private

As a plugin author, I can make these pages on my computer, so that nothing of it gets out.

Acceptance criteria:

- Given the same files in Git, when the pages are made on two computers, by two users, in folders with other names, then they are the same, byte for byte
- Given variables, a `.env` and a settings file with marked values, when the pages are made, then no mark is in a page. None is in what the command or
  the check prints either, also when it fails
- Given a file that Git does not know, such as a plugin of my own beside those of the framework, when the pages are made, then nothing of
  it is in a page. If a file that Git knows builds on it, then the command names that file, and changes no page. Installed packages are no such files
- Given no network and no database, when the pages are made, then it works, without starting an app
- Given a secret setting, when I read its entry, then it says that its value is a reference and never the secret itself. It shows the two
  forms, `env:<name of a variable>` and `file:<full path>`, in just these words. It has no default, and no other example of a value
- Given any text that a page takes from the code, such as a name, a type, a sentence, the help of an option, a default, a limit or a value of
  a log event, when it holds HTML, a link or signs that shape a page, then they are seen as text, and nothing runs or loads

## Limits

- **A machine does not see whether a sentence is right,** or says something private. Whoever reviews the change reads it.
- **Outside links are not checked:** the check needs no network for this.
- **Time:** the whole check still takes less than 60 seconds, the limit of this repository.
- **An app does not serve its description over REST yet** (RFC 37). The last criterion of S-105.4 waits for that, and nothing else does.
- **One version:** the pages are those of the code beside them.

## Both databases

The same pages. An entry that holds for one of the two only says so.

## Not included

- A website, its address and its search. Until there is one, an error does not link to its entry.
- Pages inside the packages (DEV-10): they come with the first release, made from the same files.
- Links from the six guides to entries. A guide gets them when it is changed for another reason. All other criteria hold for the guides too.
- Pages about an app's own code and about plugins of others.
- A short text for AI assistants (AIN-13), and pages in other languages.
- Sentences for all old names at once. They come step by step, those of the public packages first.

## Open questions

None.

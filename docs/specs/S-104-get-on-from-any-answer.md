# S-104: Get on from any answer

Status: accepted

Decisions used: DEV-01, DAT-03, TRU-09, OPS-01 (Agreed); DEV-03, FND-10, TRU-07, EVO-08 (Recommended)

## Purpose

Tom has an app. Today it needs a new kind of record, tomorrow the plugin of somebody else. His AI assistant does the same work, and knows only what
the **command line** (S-032) tells it.

S-032 says how every command behaves. This spec adds what is missing for an app that exists already. On 2026-12-24, an AI that had nothing but the
command line made a small library app. It got there in 29 runs, and this stood in the way:

| What it wanted                          | What it got                                                                                                        |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| To begin                                | "There is no app", and not what makes a folder an app: 6 runs of trying names                                      |
| A book needs a title, an ISBN is unique | Both can be said, but only the error for a wrong key lists it. It left both out, and the check found nothing wrong |
| To know what comes next                 | The answer to a plan and to a finished migration names no next command                                             |
| To add a plugin                         | No command. Each missing yes comes as an error, one after the other                                                |
| To know what the app has                | "The app holds together"                                                                                           |

## Stories

### S-104.1: Know what comes next

As an app developer, I can read in each answer what to do next, so that neither I nor my assistant has to guess.

Acceptance criteria:

- Given a command worked, when something is left to do before the app runs with what I changed, then the answer names one next command and why. If nothing is
  left, it says that
- Given a command failed and another command repairs it, when I read the problem, then it names that command. If only a change in a file
  helps, it names the file and the place
- Given the option for programs, when a next command is named, then it stands there as a value of its own, in parts that can be run as they are, and
  not only in a sentence
- Given the next command deletes something for good or needs a yes, when it is named, then the answer says so, and the yes is not in it
- Given a folder without an app, when I use a command that needs one, then the answer names the file that makes a folder an app, shows the smallest one that
  works, and names the command that makes a new app
- Given the next command runs code of the app or a plugin, reads a value from outside the app, or connects to a database, when it is named, then the answer says which of these
  it does. So nobody is led on from a safe question in the app of a stranger
- Given a name from a plugin or a file that a terminal or the command would read as more than a name, such as one with `;` or one that begins with a hyphen, when a next command would
  hold it, then no command is named, and the text is shown as S-011 says

### S-104.2: Ask what the app has

As an app developer, I can ask how my app stands, so that I or an assistant who sees it for the first time know where to begin.

Acceptance criteria:

- Given an app, when I ask, then I read its name and version, or `none` if it has no version, the version of the framework, each plugin with its version, each collection with its owner and
  fields, whether it is locked as it is, whether a migration is unfinished, and the next command
- Given any app, also that of a stranger, when I ask without the option for the database, then no value from outside the app is read, such as a variable or a password, and nothing is
  connected to. The answer says that the database was not asked, and names the option
- Given the option for the database, when I ask, then the answer names each finished migration that is missing there. If the database cannot be reached or is not
  set, this part is `unknown` with the reason, and the rest is there. It waits at most 5 seconds. The help of the command says that this sends a password to the host that the
  app names
- Given that option, when a person is at the terminal, then the answer names the target. Without a person it leaves the name out, also in the reason above, and says so, as S-032.2 does: a program must not get from
  here what a command that deletes for good asks for
- Given a file with a mistake, when I ask, then the answer has all that can still be read, and names the mistake as the check does (S-032.1)
- Given any app, when I ask, then no code of the app or of a plugin has run, and no file and no database has changed
- Given a password in the settings, when I ask, then it is not in the answer

### S-104.3: Add a kind of record or a field

As an app developer, I can add a collection or a field with a command, so that I need not know the form of the file.

Acceptance criteria:

- Given I name a collection and its fields, when I add it, then its file is there in the form that the check wants, with new IDs, and the answer shows
  what was written
- Given I ask for help with this command, when I read it, then it names every type of field and everything that can be said about a field, such as required,
  unique and a value to begin with, each with an example. With the option for programs, the help is one JSON object with the same facts
- Given a collection that is there, when I add a field to it, then only this field is new in its file, and all else is as before
- Given a name that is taken, a type that does not exist, or anything else that the check would refuse, when I add it, then I get the problems of the check, and no
  file has changed
- Given I leave out something that the form demands, such as the plural of a collection, whether its records belong to a workspace or to all, or whether a field holds data about a person,
  when I add it, then I am asked for each. Without a person at the terminal it ends with 3 and names all of them, with the values that each may have
- Given I leave out something that the form has a value for, such as required, unique, or what happens to a record when the one that it points to is deleted, when I add it, then that value
  counts, and the answer names each with what it means
- Given a collection was added, when I read the answer, then it says that nobody may read it before a role names it, and where roles stand
- Given a collection of a plugin, when I add a field to it, then the command fails, names the plugin, and nothing has changed

### S-104.4: Add a plugin, and take it out again

As an app developer, I can add a plugin with one command, so that I see at once all that it wants, and decide once.

Acceptance criteria:

- Given an installed plugin, when I add it, then I first read what it states: its version, what it adds to which collections, each right that it asks for, what needs
  a yes, the services that it offers, and each setting that it cannot do without. None of its code runs before I say yes to these and to running it
- Given its code asks for more than it stated, such as writing my tickets, when that is found, then I am asked for that too, in the same run
- Given I said yes to all, when the command ends, then the plugin stands in the configuration with exactly these yeses, and the app is locked
- Given I say no, a problem remains, or the command is stopped, when I look afterwards, then the configuration and the lock file are both as before, or both new.
  If the computer itself stopped between the two, the check says so, and the same command repairs it
- Given nobody is at the terminal, when a program adds it, then options have to name each right and say that its code may run. If one of those that it states is missing, it ends with 3, names all
  of these, and none of its code has run. If its code then asks for more, it ends with 3 again and names all of that. Nothing has changed in either case. There is no option that says yes to
  everything
- Given two plugins would offer the same service (S-001.4), when I add the second, then I am asked which one the app uses, also if no plugin needs it, and my choice is saved with the rest. A choice that
  the app has stays. Without a person, an option has to name it, or it ends with 3 and names both
- Given the plugin cannot do without a setting, when it was added, then the answer names each such setting and where its value may stand. It does not say whether there is one, because it does
  not look outside the app
- Given a plugin that is not installed, when I add it, then the command fails with `plugin.not_installed`, and installs nothing
- Given I take a plugin out, when it ends, then the plugin, its yeses, its settings and each choice of it are gone from the configuration, the answer names each of them, no value of a setting, and the app is locked.
  Its records stay in the database (EVO-08), and the answer says so
- Given another plugin, a schema file or the configuration of the app needs it, when I take it out, then the command fails, names each place, and nothing has changed. If another plugin offers the
  same service, that one counts from then on, and the answer says so. If several do, I am asked which, as above
- Given a role or an action of the app may need it, when I took it out, then the answer says that the code of the app was not looked at, and the next command is the check. It also says that the
  check does not see what an action asks for only while it runs
- Given I add it again, when it asks, then no earlier yes counts

## Limits

- **Safe for the app of a stranger** are S-104.2 without its option, S-104.3, and taking a plugin out: they run no code of the app or a plugin, read nothing from outside and connect to nothing.
  Adding a plugin is so up to the first yes.
- **All of S-032 holds** for these commands too: the ends 0 to 3, the option for programs, and that nobody is waited for. Adding
  and taking out can be tried too: the answer is the same, and nothing has changed.
- **Files stay the source** (DAT-03). Whoever writes them by hand gets the same app, and what a command wrote can be changed by hand. A command never writes over a
  change that somebody made while it ran: it fails with `cli.busy`, as when two of them run at once.
- **The next command** is the first of these that is left: repair the first problem, lock, plan, finish, expand, start. If only the database knows what is left, and it was not
  asked, it is the question of S-104.2 with its option. After a plugin was taken out, the check comes before all of these.
- **An older yes** for a right is not asked for again when a plugin that is already there gets a new version. What changed stands in the lock file (S-013.1).
- **A yes at the terminal is no proof of a person.** An assistant there can give it. The change of the configuration stands in the review.
- **While somebody develops** (S-090), these commands work, and the app follows as after any other saved file.
- **A folder of another user** of the computer is refused as by every command.
- The 5 seconds are a first value.

## Both databases

The same commands and answers.

## Not included

- Changing or removing a collection or a field by command: that is a change in its file, and planning shows what is lost (S-023).
- Roles and actions by command, and a list of the actions, because only running code can say it.
- Finding and installing packages.
- What other specs have: a new app (S-032.5, S-099), one command that follows each file (S-090), a new version of the framework (S-076), a plugin of
  one's own (S-101), and help on a server (S-072).

## Open questions

None.

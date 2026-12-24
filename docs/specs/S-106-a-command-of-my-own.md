# S-106: A command of my own

Status: accepted

Decisions used: BEH-01, AUT-02, DEV-01, FND-03, FND-05, TRU-09 (Agreed); DEV-03, FND-10 (Recommended)

## Purpose

Tom's help desk has a task that no command of the framework does: counting the open tickets of each team again. So he writes a file beside the app. It has to open the database, find the person and report errors by itself, and nobody finds it who does not know its name. Our own example app has such a file: 50 lines to make somebody a member.

A **command of one's own** is a command that the app or a plugin adds to the **command line** (S-032). Its **owner** is that app or plugin. The example is `recount` of the plugin `csat`, which takes a team and a number of days.

## Stories

### S-106.1: Give my app a command

As an app developer, I can add a command to my app, so that my colleagues and I do a task in the same way.

Acceptance criteria:

- Given I described a command with its name, one sentence and its options, and wrote its code, when I run it, then the code gets the options, and nothing had to be built or registered elsewhere
- Given an option is a text, a whole number, a yes or no, or one of a list, and may be needed, when somebody gives a wrong value, then it ends with 2 and names the option and what it may be. If a needed one is missing, S-032.2 holds. In both cases none of the command's code has run
- Given the app does not hold together (S-032.1) or is not locked as it is, when I run a command of one's own, then its code does not run, and I get the problems of the check
- Given a mistake in the description, or two commands of one owner with one name, when I check the app, then the check names each place

### S-106.2: Find and use the command of a plugin

As an app developer, I can see which commands my app has, so that neither I nor my assistant has to read code.

Acceptance criteria:

- Given an app with `csat`, when I ask for help, then I see each command of the app and of `csat` with its owner and its sentence. The help of one command shows its options, whether it uses records, and that it runs code of its owner. With the option for programs, both are one JSON object with the same facts
- Given any app, also that of a stranger, when I ask for help, then no code of the app or a plugin has run, no value from outside the app was read, and nothing was connected to
- Given no app, or one whose files cannot be read, when I ask for help, then I see the commands of the framework, and why there are no others
- Given two plugins that both have a `recount`, when I use either, then its owner is part of what I type, and the right one runs
- Given a new version of the framework or a new plugin brings a name that is there already, when I use the old command, then it does what it did before
- Given I type `recount` without its owner, when it runs, then it ends with 2 and names the commands of that name with their owners
- Given I add a plugin (S-104.4), when I read what it states, then its commands are named there. After it was taken out, they are unknown commands

### S-106.3: Do no more than I may

As an owner, I know that a command is no way around the rules, so that anybody may write one.

Acceptance criteria:

- Given a command that uses records, when it is run, then the person for whom it runs has to be named, and so has the workspace if the app allows more than one. Without them S-032.2 holds
- Given it runs for Ana, who may read the tickets of Red, when it lists, counts or looks for tickets, then it gets those of Red. A ticket of Blue is as one that does not exist
- Given it runs for Ana, when it changes something, then it does so through an action, and what she may not do fails with `access.denied`. The command of a plugin can also do no more than the plugin states (S-104.4)
- Given it changed a ticket, when I read the history, then it says "command line, for Ana", and names the command and its owner
- Given a production target, or one that does not say what it is, when a command that uses records is run, then S-032.4 holds as for an action: whoever is not signed in as that person gets `cli.sign_in_required`, and none of its code has run
- Given a command that does not say that it uses records, when it asks for records or an action, then it fails and says what is missing in its description. It gets no value from outside the app and no connection from the framework, and runs on any target
- Given anybody asks for a command over the network, whatever their rights, then there is none

### S-106.4: Trust its answer

As an app developer, I can use a command of one's own in a script like any other, so that I learn the rules once.

Acceptance criteria:

- Given it worked, when it ends, then it ends with 0 and shows the result that its code gave. With the option for programs, the output is the one JSON object of S-032.3, with this result
- Given its code reports a problem, or an action refuses, when it ends, then it ends with 1, and the problem has a code, a place, what is wrong and a repair
- Given its code fails in a way that nobody foresaw, when it ends, then it ends with 1 and names the command, the kind of the error, and the file and line. The text of the error is shown only if a person is at the terminal, because it could hold a password
- Given its code prints something while it runs, when I look, then I see it apart from the answer, and it is never inside the JSON object. All text of its owner is shown as S-011 says
- Given it runs, when I stop it with Ctrl+C, then it ends within 10 seconds, and not with 0. What an action has saved stays, and the action that was under way is saved whole or not at all

## Limits

- **An app trusts the code of a plugin whole.** Code that opens the database or reads a password by itself is not stopped. These rules hold for all that it gets from the framework.
- **A secret in a result:** the framework writes none there. It cannot see whether the code of a command does.
- **An action with a role of its own** (S-022) has this role here too.
- **On a production target, commands that use records cannot run** until there is a way to sign in at the terminal. S-032.4 decided so for actions.
- **No limit of time,** and nothing stops the same command from running twice at once: each action keeps its rules (S-051).
- The 10 seconds are a first value. Code that has not ended by then is ended.

## Both databases

The same commands and answers.

## Not included

- Changing or replacing a command of the framework or of another owner.
- Commands that delete for good other than through an action, and an option to try a command of one's own.
- Asking questions while it runs, running at fixed times (S-084), and work across workspaces.
- Making the files of a new command with a command.

## Open questions

None.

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

- Given I described a command with its name, one sentence, what it takes and examples, and wrote its code, when I run it, then the code gets what was typed, and nothing had to be built or registered elsewhere
- Given I ask the command line for a new command, when it ends, then a described command with code that runs is there. A file that exists is never written over
- Given a value may be a text, a number, a date, a yes or no, one of a list, a file, or several of these, by name or by its place, needed or with a value to begin with, when somebody gives a wrong one, then it ends with 2 and says which value is wrong and what it may be, and never what was given. If a needed one is missing, S-106.4 or else S-032.2 holds. None of the command's code has run
- Given a program has all values as one JSON object, in a file or on the input, when it runs the command, then the same checks and the same result follow. A value that is given in both ways ends with 2
- Given the app does not hold together (S-032.1) or is not locked as it is, when I run a command of one's own, then its code does not run, and I get the problems of the check. An unfinished migration is no such problem: while I develop (S-090) there nearly always is one
- Given the tables of the target do not fit the schema files, so that the app itself could not run on it, when I run a command that uses records, then its code does not run, and the answer says so
- Given a mistake in the description, or two commands of one owner with one name, when I check the app, then the check names each place

### S-106.2: Find and use the command of a plugin

As an app developer, I can see which commands my app has, so that neither I nor my assistant has to read code.

Acceptance criteria:

- Given an app with `csat`, when I ask for help, then I see the commands of the framework, of the app and of each plugin, by owner. The help of one command has its values, its examples, what it uses (S-106.3), and that it runs code of its owner. With the option for programs, both are one JSON object with the same facts
- Given any app, also that of a stranger, when I ask for help, then no code of the app or a plugin has run, no value from outside the app was read, and nothing was connected to
- Given no app, or one whose files cannot be read, when I ask for help, then I see the commands of the framework, and why there are no others
- Given two plugins that both have a `recount`, when I use either, then its owner is part of what I type, and the right one runs
- Given a new version of the framework or a new plugin brings a name that is there already, when I use the old command, then it does what it did before
- Given I type `recount` without its owner, when it runs, then it ends with 2 and names the commands of that name with their owners
- Given I add a plugin (S-104.4), when I read what it states, then its commands are named there. After it was taken out, they are unknown commands
- Given the configuration of the app switches off a command of a plugin or the framework, when I use it, then it ends with 2 and says where it was switched off. A plugin cannot switch one off, and nobody can put another in the place of one

### S-106.3: Do no more than I may

As an owner, I know that a command is no way around the rules, so that anybody may write one.

Acceptance criteria:

- Given a command, when it is described, then it says whether it uses records, settings of its owner, both or neither. Asked for anything else, the framework refuses, and says what is missing in the description. A command that uses neither gets no value from outside the app. Only one that uses records is bound to the kind of target. The others run whatever it is
- Given a command that uses records, when it is run, then the member or program for whom it runs has to be named, and so has the workspace if the app allows more than one. Without them S-032.2 holds
- Given it runs for Ana, who may read the tickets of Red, when it lists, counts or looks for tickets, then it gets those of Red. A ticket of Blue is as one that does not exist, and a field that she may not read is not there
- Given it runs for Ana, when she loses a right or leaves Red meanwhile, then no question, portion or action that begins after that gives or changes what she lost (S-042.4). What was read or saved before stays
- Given it runs for Ana, when it changes something, then it does so through an action, and what she may not do fails with `access.denied`. The command of a plugin can also do no more than the plugin states (S-104.4)
- Given it changed a ticket, when I read the history, then it says "command line, for Ana", and names the command and its owner
- Given several workspaces are named, or all, when it runs for Ana, then it runs once in each in which she is a member, and the answer has a result for each. If one fails, the others go on, and it ends with 1. A workspace that is named and in which she is no member is as one that does not exist
- Given a production target, or one that does not say what it is, when a command that uses records is run, then S-032.4 holds as for an action: whoever is not signed in as that person gets `cli.sign_in_required`, and none of its code has run
- Given anybody asks for a command over the network, whatever their rights, then there is none

### S-106.4: Talk with whoever runs it

As an app developer, I can let my command ask and show how far it is, so that a colleague needs no guide.

Acceptance criteria:

- Given a person is at the terminal, when a needed value is missing or the code has a question, then they are asked: for a text, a secret, one or several of a list, or a yes. What they type for a secret is not shown. With several workspaces, a question of the code comes in each and names it, and an option answers it for all
- Given nobody is there, when the code has a question, then the command ends with 3 and names the option that answers it. A question without such an option is a mistake that the check cannot see, and the answer says so. If an action has saved something before the question, it ends with 1 instead, and says that
- Given a secret is needed, when it is given as an option, then the command ends with 2: others on the computer can read it there. It may come from a question, a file or a variable
- Given long work, when the code says how far it is, then the person sees it, and a program that reads the answer gets none of it in there
- Given the result is a list, when a person looks, then it is a table. A program gets the values

### S-106.5: Change much without fear

As an app developer, I can say that a command is dangerous, so that nobody runs it by mistake.

Acceptance criteria:

- Given a command whose description says that it deletes for good, when it is run, then all of S-032.4 holds: the target is named and typed, or given by an option
- Given an action that deletes for good, when a command that does not say so runs it, then it fails, and nothing is deleted
- Given the option to try, when a command that uses records runs, then each of its actions is a dry run (S-051), nothing has changed, and the answer says that each was tried by itself. The code can ask whether it is a try
- Given a command that says that it cannot be tried, when it is tried, then it ends with 2, and none of its code has run
- Given a command that says that it runs once at a time, when a second one starts on the same target, then it fails with `cli.busy`, and the first goes on. Once the first has ended, also killed, another can run

### S-106.6: Trust its answer

As an app developer, I can use a command of one's own in a script like any other, so that I learn the rules once.

Acceptance criteria:

- Given it worked, when it ends, then it ends with 0 and shows the result that its code gave. With the option for programs, the output is the one JSON object of S-032.3, with this result
- Given its code reports a problem, or an action refuses, when it ends, then it ends with 1, and the problem has a code, a place, what is wrong and a repair
- Given its code fails in a way that nobody foresaw, when it ends, then it ends with 1 and names the command, the kind of the error, and the file and line. Only a person at the terminal sees the text of the error as well, and S-032.3 goes first: a text that holds the value of a secret setting is left out whole (S-014, "Limits"), and the answer says so
- Given its code prints something, when I look, then I see it apart from the answer, and it is never inside the JSON object. All text of its owner is shown as S-011 says
- Given it runs, when I stop it with Ctrl+C, then its code hears it, and it ends within 10 seconds, and not with 0. What an action has saved stays, and the action that was under way is saved whole or not at all
- Given a test, when it runs a command with values and answers to its questions, then it gets the result, the problems and the end, without a program of its own and without a terminal

### S-106.7: Run a file once

As an app developer, I can run a file of mine in the app, so that a task of today needs no command.

Acceptance criteria:

- Given a file of the app, when I run it with values, then its code gets what a command that uses records gets, and S-106.1 and S-106.3 to S-106.6 hold as for such a command: the app has to hold together, a question while nobody is there does not wait, and it can be tried. The history names the file
- Given it has no description, when it runs, then its values are handed over as they were typed, and it may run twice at once
- Given such a file runs an action that deletes for good, when it is run, then that fails as in S-106.5, whatever the options, and nothing is deleted. The answer says that this needs a command
- Given a file outside the folder of the app, also through a link, when I run it, then it ends with 2, and nothing of it has run

## Limits

- **An app trusts the code of a plugin whole.** Code that opens the database or reads a password by itself is not stopped. These rules hold for all that it gets from the framework.
- **A secret in a result:** the framework writes none there. It cannot see whether the code of a command does.
- **An action with a role of its own** (S-022) has this role here too.
- **Several actions** of one command are not saved together. What belongs together belongs into one action.
- **No limit of time.** The 10 seconds are a first value. Code that has not ended by then is ended.
- **Which of several errors comes first** stands in S-032, "Limits". The problems of the app come after these.

## Both databases

The same commands and answers.

## Not included

- How somebody signs in at the terminal, which S-032.4 asks for on a production target. Until that is there, commands that use records run only with targets for development and test.
- Running at fixed times: S-084 does that with an action. Work across all workspaces without a member.
- Other names for one command, and putting another in the place of one of the framework.
- Working with single records from the command line, and a console to try lines of code.

## Open questions

None.

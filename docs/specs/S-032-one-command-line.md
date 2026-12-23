# S-032: One command line for people and programs

Status: accepted

**One part waits for a test:** the 3 and 5 minutes in S-032.5 (Q-DEV-5). Nobody builds towards these numbers before. All the rest does not
depend on it.

## Purpose

An app developer changes their app and wants to know whether it still holds together. So do a colleague, a build server and an AI
assistant.

The **command line** does each task of an app developer with one command. The **check** answers whether an app holds together, without
starting it. A **target** is the database that a command works on.

Follows DEV-01, DEV-02, DEV-03, DEV-06, OPS-01, BEH-01, CON-16, S-011, S-013, S-022, S-025, S-036 and S-042.

## Stories

### S-032.1: Ask one question

As an app developer, I can run one check, so that I need not know its steps.

Acceptance criteria:

- Given an app without mistakes, when I check it, then it says so and ends with 0
- Given a mistake in the configuration, one in a schema file and one in an action, when I check, then I hear the problems of each step
  that could run, and which steps could not. It ends with 1
- Given the same files and packages, when a person, a build server and an agent check them, then all three get the same problems in the
  same order
- Given there is no database, when I check, then the answer names the steps that were not checked. With the option for all steps, it
  ends with 1
- Given a setting or secret that comes from outside the app (S-012) is absent or wrong on this computer, when I check, then that is no
  problem, and the actions are checked all the same. The check does not read such values, and says that it did not check them. With the
  option for all steps it reads them, and what is absent or wrong is a problem
- Given a setting is wrong in the app's own configuration, when I check, then it is a problem on every computer
- Given code of a plugin that does not end, when the app is checked, then the check stops after 60 seconds at the latest, names the plugin and ends
  with 1
- Given any app, when it is checked, then the check itself has changed no file of the project and no database

### S-032.2: Never wait for nobody

As an app developer, I can use every command on a build server, so that none hangs.

Acceptance criteria:

- Given no person is at the terminal, when a command needs a yes or a value, then it changes nothing, ends with 3 within 1 second, and
  names the option that is missing. If the option has to hold the name of a target, the answer does not say that name
- Given an unknown command or option, when I use it, then it ends with 2, changes nothing, and suggests the nearest name if one
  differs in at most 2 letters

### S-032.3: Read the answer with a program

As an app developer, I can let a program read the answer, so that a changed word breaks nothing.

Acceptance criteria:

- Given any command with the option for programs, when it ends, then its output is one JSON object. It says whether it worked, the
  result and the problems. After a crash it holds `cli.internal_error`. Starting the app is no such command: it goes on, and writes its log (S-057)
- Given a problem, when I read it, then it has a code, the place, what is wrong and how to repair it
- Given a password in a setting, when any command prints something, also after a crash, then no part of it is in there. Text from a
  plugin is shown as S-011 says

### S-032.4: Hit only what I meant

As an app developer, I can see what a command will hit, so that I never empty the wrong database.

Acceptance criteria:

- Given a command that deletes something for good, when I run it, then it names the target and what is lost, and I have to type that
  name. "Yes" is not enough
- Given nobody is at the terminal, when such a command runs, then an option has to hold the name of the target. A wrong name ends with
  2, and nothing is lost
- Given such a command was stopped halfway, when I run it again, then the result equals a run without a stop
- Given such a command is going on, when a second one starts on the same target, then it fails with `cli.busy`, and the first goes on
- Given the option to try it, when I run such a command, then it says what it would do, and nothing has changed
- Given a target marked as production, or one that does not say what it is, when I load test data into it or reset it, then it fails
  with `cli.production_target`, whatever the options
- Given I run an action from the command line, when it runs, then I name the person or program for which it runs, and what they may not
  do fails with `access.denied`. On a production target, or one that does not say what it is, I also have to sign in as that one
- Given such an action ran for Olga, when I read the history, then it says "command line, for Olga", and never only Olga
- Given such an action is risky, when it is sent, then it is held until a person says yes (S-036). Neither a name nor a saved
  sign-in is a yes. In an app that has no way to ask for this yes, and in every app until S-036 is built, it fails with
  `approval.not_available`, and nothing happens

### S-032.5: Start from nothing

As an app developer who is new, I can get to a running app alone, so that I can judge it.

Acceptance criteria:

- Given a computer with Node.js, a container program and the image of the database, when I create an app and start it, then I can open
  it after at most 3 minutes, and after at most 5 without that image
- Given a new app, when I look at its files, then its secrets are random, and the file that holds them is not saved with the app's text
- Given a new app, when I look at the settings outside it, then its target says that it is for development
- Given creating an app was stopped halfway, when I create it there again, then it succeeds as if it had not been stopped
- Given a folder that holds anything else, when I create an app there, then it fails with `cli.folder_not_empty`, and nothing in it has changed

## Limits

- A command ends with 0 for success, 1 for problems, 2 for wrong use and 3 for a missing yes or value (DEV-03). If several hold, the first
  of these counts: an unknown command or option, `cli.production_target`, a missing yes or value, a wrong name, `cli.busy`.
- **Who has not signed in** where an action needs it hears only that, with 3, and not what the named person may do.
- **The same answer everywhere** holds for a check without the option for all steps. With it, the values and the database of the computer
  count too.
- **Production** is what the settings outside the app call so. It is the setting by which the app itself knows how to run
  (S-057.5), and there is no second one. The word `test` means a database that may be emptied, while its app
  runs as in production. A target that does not say what it is, or says something unknown, counts as production. It also does if its
  address comes from another place than this word, such as a variable beside a file: the word may then speak of another database. Whoever can change these settings can
  change that.
- **While somebody develops** (S-090), a plain yes is enough to lose values in a database that developing itself made. For every other one, the name
  has to be typed.
- The 60 seconds of a check are a first value.
- The check runs code of the app and its plugins, because actions are described in code (S-022). Do not check the app of a stranger on a
  computer that matters, nor a change proposed by somebody outside on a build server that has passwords.
- Whoever has the password of a database can do anything to it without these commands. An agent at the terminal can pass the name of a
  target too.

## Both databases

The same commands and answers.

## Not included

- Working with records every day, saying yes to an agent (S-036), commands of plugins, updates, and reloading.
- The name of the command, which is not decided yet.

## Open questions

None.

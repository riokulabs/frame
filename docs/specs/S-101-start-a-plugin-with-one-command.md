# S-101: Start a plugin with one command

Status: accepted

Decisions used: FND-03, FND-05, TRU-09, DEV-01 (Agreed); FND-10, DEV-02, DEV-03, DEV-08, DEV-11 (Recommended)

## Purpose

Nora wants to write a plugin for others. A plugin does nothing alone. So she first makes an app, joins the two by hand, and later has to
keep her app out of what she gives away.

With one command she gets a plugin that does one small thing, and beside it a **trial app**: a small app that is there only to try the
plugin in. Tom, who needs a plugin only for his own app, starts in the same way inside his app.

## Stories

### S-101.1: See a plugin work at once

As a plugin author, I can start with a plugin that already runs, so that I change something that works.

Acceptance criteria:

- Given an empty folder, when I start a plugin there and run only the commands that were printed, then the trial app runs, and I can use what
  the plugin adds: one collection of its own, and one action
- Given I change a line of the plugin and start the trial app again, when I use the action, then I see the change, without building or
  copying anything by hand
- Given a folder that holds anything, when I start a plugin there, then it fails with `cli.folder_not_empty`, and nothing in it has changed
- Given it was stopped halfway, when I start it there again, then it succeeds as if it had not been stopped
- Given a name that a plugin cannot have, when I start one, then the command ends with 2 and says what a name may look like. No folder is made
- Given the trial app, when I look at its settings, then it says that it is for development, and its passwords and keys are random

### S-101.2: Know that it still works

As a plugin author, I can run a test that came with it, so that I notice when I break something.

Acceptance criteria:

- Given a new plugin, when I run its tests, then they pass, on the database that the trial app uses, and with one option on the other one
- Given I break the action, when I run them, then one fails and names what it expected
- Given a member without the right to the action, when the test uses it as them, then it is refused. This test comes with the plugin
- Given two workspaces, when the test looks from one into the other, then it finds nothing of the plugin's records. This one comes too

### S-101.3: See what it asks for

As a plugin author, I can read what my plugin asks of an app, so that I ask for as little as I can.

Acceptance criteria:

- Given a new plugin, when I look at what it asks for, then it asks for no right to anything of the app
- Given my code uses something that the plugin does not say, when the trial app is checked, or at the latest when that code runs, then it
  is refused, and the error names the plugin and what it has to say
- Given I ask for a right, when I start the trial app, then it does not start until I agreed to it there, as in every other app. So I see
  what those who install it will see

### S-101.4: Give away the plugin and nothing else

As a plugin author, I can pack only what belongs to the plugin, so that no password of mine reaches others.

Acceptance criteria:

- Given I pack the plugin with the framework's command, or pack or publish it with the package manager's own, when I look into the package, then nothing of the trial app is in it: no record, setting, password, key or
  migration
- Given a file of the plugin's own folder that holds settings or keys, such as one whose name begins with `.env`, when I pack it in
  either way, then it is left out, also if I listed it, or packing is refused. A line names the file
- Given I pack it with the framework's command, when it is done, then I see the list of files, and what the plugin asks of an app. Nothing is
  sent anywhere
- Given a new plugin, when somebody installs its package, then no code of it runs by being installed. If I add such code, then packing is
  refused in either way, and a line names it
- Given another app, when it enables this package, then the plugin does there what it did in the trial app

### S-101.5: Start one inside my app

As an app developer, I can start a plugin in my own app, so that I keep a part of it separate.

Acceptance criteria:

- Given Tom's app, when he starts a plugin in it, then the plugin gets a folder of its own, with its tests, and no trial app. No file that
  was there is changed
- Given the plugin is there and he did not enable it, when his app starts, then it runs as before. The command printed what to do to enable it
- Given a plugin of this name is in the app already, or its folder exists, when he starts one, then it fails and names it, and nothing has
  changed. If a start that was stopped halfway left the folder, then the same command goes on, as in S-101.1
- Given a folder that is no app, when he asks for a plugin inside an app, then the command ends with 2 and says so

## Limits

- **An app trusts the code of a plugin whole.** What the plugin asks for shows what its author means to do, and stops no attack.
- **A password that stands in the code** is not found. The command shows the list of files, so that Nora can look.
- **It works with the version of the framework that made it.** Trying it with others is not part of this.
- **The trial app is never for real data,** and is not updated by itself.
- **No question is asked** (S-032.2). What was not said has a value, and the command names it.

## Both databases

The same plugin, tests and answers.

## Not included

- Publishing, and a place to find plugins.
- A check of a plugin against several versions of the framework.
- Screens of a plugin, and services that it offers to other plugins.
- Seeing a change without starting again.
- What a plugin may do in an app, and what a new version changes. The guide on rights shows it.

## Open questions

None.

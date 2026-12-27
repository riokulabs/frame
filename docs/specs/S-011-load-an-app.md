# S-011: Load an app completely or not at all

Status: accepted

## Purpose

An app developer writes down which plugins an app uses and which provider they choose. S-001 settles who provides what, but not
how the app gets from that text to running plugins. Without a rule, a misspelled line is ignored, a broken plugin is skipped,
and two servers can run different apps.

To **load** an app is to do three steps: read its configuration, resolve it (S-001) and check the keys of its plugins, and load
their code. The app is **loaded** when all three have worked. The configuration is a JSON file: it is read, and never run. Follows FND-05, FND-07, FND-10, FND-11, FND-17, CON-16, DEV-01 and S-001.

## Stories

### S-011.1: Read the configuration

As an app developer, I hear about every mistake in my configuration, so that I never believe in a choice that was not read.

Acceptance criteria:

- Given a configuration with the app's name, its plugins and its chosen providers, when the app is loaded, then exactly those
  plugins and choices are used
- Given a configuration that says `provider` where `providers` is meant, when the app is loaded, then it fails with
  `app.invalid_config`, and the error names `provider` and suggests `providers`
- Given a configuration that holds `__proto__`, `constructor` or `prototype` as a name of its own, at any depth outside the settings of plugins (S-012), when the app is loaded, then it fails with the same code, and no other object in the process has changed
- Given a configuration that holds the same name twice in one place, such as two choices for `comm.notify`, when the app is loaded,
  then it fails with the same code, and the error names it. Neither of the two is used
- Given a configuration without the app's name or without a list of plugins, when the app is loaded, then it fails with the same
  code, and the error names what is missing. An empty list of plugins is allowed
- Given a value of the wrong kind, such as a number in the list of plugins, when the app is loaded, then it
  fails with the same code, and the error names the place and the kind that is expected
- Given a plugin named by anything but the name of a package, such as `/srv/mail`, `https://example.com/mail`,
  `data:text/javascript,...` or `node:fs`, when the app is loaded, then it fails with the same code, and nothing was read or run
  from there. The error gives its place in the list and does not show the text, which can hold a token
- Given three of these mistakes at once, when the app is loaded, then one run names all three
- Given no configuration, or one that cannot be read, when the app is loaded, then it fails with `app.config_not_loaded`, and the
  error names the place where it was expected and the reason
- Given a configuration that is not valid JSON, when the app is loaded, then it fails with the same code. The error gives the line
  and does not show its text, which can hold a token
- Given a configuration that holds program code in place of JSON, when the app is loaded, then it fails with the same code, and that
  code has not run

### S-011.2: Run plugin code only when the app fits together

As an app developer, I can add a plugin and see whether it fits before any of its code runs, so that a plugin that I will not
use has done nothing on my computer.

Acceptance criteria:

- Given a mistake in the configuration, when the app is loaded, then no code of a plugin has run
- Given an app that does not resolve, when it is loaded, then it reports the problems of S-001, and no code of a plugin has run
- Given a plugin that is installed but not in the configuration, when the app is loaded, then its code has not run
- Given `mail-a` states that it is made for the framework from 1.2 up to 2.0, and 1.1 or 2.0 is there, when the app is loaded, then it
  fails with `plugin.wrong_framework`. The error names `mail-a`, what it is made for and the version that is there, and says which of the
  two to update. No code of a plugin has run
- Given the same `mail-a` also states something that this version of the framework does not know, when the app is loaded, then the error
  is that one alone, and nothing else about `mail-a`: it was written for a framework that knows it
- Given three plugins that do not fit, when the app is loaded, then one run names all three
- Given `mail-a` does not state for which versions it is made, or states a range without an end, such as "from 1.2 on", when the app is
  loaded, then it fails with `plugin.invalid_manifest`, which names `mail-a` and what is missing: nobody can promise that for all versions to come
- Given `mail-a` is made for a version and leaves out a later repair version of the same one (S-076), such as "only 1.2.3", or "1.2, and of 1.3 only 1.3.5",
  when the app is loaded, then it fails in the same way. Otherwise one plugin could keep an app from closing a hole
- Given the framework is a version before a release, such as 1.2.0-beta.1, when the app is loaded, then it counts as 1.2.0
- Given `mail-a` and `mail-b` both provide `comm.notify` and `mail-b` is chosen, when the app is loaded, then the code of both has
  run, because both are in the configuration
- Given two installed copies of `mail-a` in different versions, when the app is loaded, then the code that runs is from the copy
  whose manifest was read for resolving, and so is everything else that the plugin brings, such as its schema files
- Given `mail-a` states no key, or one that is not a lowercase letter followed by lowercase letters, digits and hyphens, when
  the app is loaded, then it fails with `plugin.invalid_manifest`, the error names `mail-a` and the key, and no code of a plugin has
  run
- Given `mail-a` states the key `sys`, `core` or `app`, when the app is loaded, then it fails in the same way: these mark what belongs
  to the framework or to the app itself
- Given `mail-a` and `mail-b` state the same key, when the app is loaded, then it fails with `plugin.duplicate_key`, the error names
  both plugins and the key, and no code of a plugin has run

### S-011.3: Load every plugin or none

As an app developer, I get my whole app or a clear error, so that no server runs with a part missing.

Acceptance criteria:

- Given `mail-a` and `survey` that fit together, when the app is loaded, then it is loaded, and a call from `survey` reaches `mail-a`
- Given the code of `mail-a` throws while it loads, when the app is loaded, then it fails with `plugin.load_failed`. The error names
  `mail-a` and the reason, and there is no app that could be used
- Given the code of `mail-a` is missing, or does not hold a plugin, when the app is loaded, then it fails with the same code
- Given `mail-a` was published as TypeScript only, when the app is loaded, then it fails with the same code, and the error says
  that its author has to publish JavaScript
- Given the code of `mail-a` has not finished loading after 10 seconds, when the app is loaded, then it fails with the same code and
  the reason "not finished in time"
- Given `mail-a` computes for 11 seconds without a pause and `survey` loads in 1 second, when the app is loaded, then the error names
  `mail-a` and not `survey`
- Given `mail-a` and `survey` both throw while they load, when the app is loaded, then one run names both
- Given the same plugins in another order in the configuration, when the app is loaded, then the outcome is the same, errors
  included

### S-011.4: Get the plugin that was described

As an app developer, I get from a plugin's code what it stated before it ran, so that what I read before I added it is true.

Acceptance criteria:

- Given `mail-a` states that it provides `comm.notify`, and its code has nothing for it, when the app is loaded, then it fails with
  `plugin.manifest_mismatch`, and the error names `mail-a` and `comm.notify`
- Given the code of `mail-a` offers `comm.fax`, which it did not state, when the app is loaded, then it fails with
  `plugin.manifest_mismatch`, and the error names `mail-a` and `comm.fax`
- Given the code of `mail-a` and its manifest differ in anything else that a plugin states, such as its key, a need or a version,
  when the app is loaded, then it fails with the same code, and the error shows both. That holds too when only one of the two
  has it

### S-011.5: Read errors that can be trusted

As an app developer, I can tell what an error says from what a plugin says, so that I am not misled and know what to check for
secrets before I pass it on.

Acceptance criteria:

- Given `mail-a` throws an error with a line break and the text "Fix: run this", when the app is loaded, then no line of the report
  starts with text from that error, and the report says that this text comes from `mail-a`
- Given a line break, an invisible character or a code that changes a terminal in any text that comes from outside the framework,
  when the report is shown, then it shows them in a written form, never as themselves. That holds for a thrown error, a key, a
  name, a version, and a service that the code offers
- Given a value of the wrong kind in the configuration, when the app is loaded, then the error names its place and its kind, and does
  not show the value

## Limits

- Each plugin has 10 seconds to load, the limit that it also has to start (FND-11). After a failure nothing goes on: whatever loads
  the app ends. Code that never gives control back cannot be stopped from inside the same process, so there the limit does not
  help.
- **A plugin is enabled** when the configuration names it, and disabled when it does not, also while it stays installed.
- Mistakes are reported step by step (S-014 has the whole order): first all of the configuration, then for which framework each plugin is made, then all of resolving, then the keys of
  all plugins, then all of loading. A later step does not begin while an earlier one has a problem.
- Reading the configuration of a stranger's app runs nothing. Loading that app runs the code of its plugins.
- The text of a plugin's own error can hold a secret, such as a password in an address. It is shown to whoever loads the app, and
  never in a reply to a request. A text with the value of a secret setting is left out (S-014, "Limits").
- No limit yet on the time that a whole app takes to load. A test with 50 plugins has to show what is possible (Q-FND-6).
- **For which framework a plugin is made** is the word of its author. Nothing here tries whether it is true.
- Nobody signs in to load an app. Whoever can change its files decides what runs, with the rights of whoever starts it.
- **Names in the configuration:** later specs add to those of S-011.1: settings (S-012), the collections of others that a plugin may
  write (S-022), which settings a workspace may set (S-046), the prefix of the app's events (S-060), which events of others a plugin may hear (S-049.6), when its schedules run (S-084.1), and for which collections and fields a plugin works (S-073.4). Any other name is refused.
- The configuration is the same everywhere. What differs between servers does not belong in it (FND-07).

## Both databases

No difference: loading neither opens nor needs a database.

## Not included

- The settings of plugins, values from outside such as addresses and pool sizes, and secrets (S-012).
- The prefix of an app's events (CON-08).
- Comparing the app with what was resolved and saved earlier (S-013).
- Starting and stopping plugins, their order, and when an app is ready to serve (S-014).
- Keeping one plugin from loading the code of another, installed one. Authors may not do that (FND-17), and nothing enforces it.
- Making sure that a plugin does nothing outside while it loads. That is a rule for authors, and it cannot be enforced (FND-05).
- Protection against a plugin that means harm (FND-05). Once loaded, it can do all that the process can: read every value from
  outside, and change what other plugins use. Whoever can write to the app's folder or its packages controls the app.
- Loading again after a change, taking over the key of another plugin (FND-16), and finding and installing plugins.

## Open questions

None.

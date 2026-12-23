# S-012: Settings of plugins, and secrets

Status: accepted

## Purpose

A plugin needs values that its author cannot know, such as the address of a mail server. Some differ between computers, and some are
secret. Without rules, a misspelled setting is ignored, a wrong value fails hours later, and a password ends up in the app's text or
in an error that is passed on.

A **setting** is a named value that a plugin states it can take, with its kind, whether it is required, and perhaps a default. A
**secret setting** is one that the plugin marks as secret. It never holds the secret, only a **reference**: where the secret
stands outside the app. Follows FND-05, FND-07, FND-10, CON-16, DEV-01, S-001 and S-011. Until now S-011 refuses a configuration that
names settings; with this spec it may name them, under the key of the plugin.

In the examples, `mail-a` takes `host` (text, required), `port` (whole number, default 587) and `password` (secret, required).
`survey` takes `delayHours` (whole number from 0, default 2).

## Stories

### S-012.1: Hear about every wrong setting

As an app developer, I hear about every wrong or missing setting before any plugin runs, so that no mail fails hours later.

Acceptance criteria:

- Given only `host` and `password` are set, when the app is loaded, then `mail-a` gets the port 587
- Given the app sets `delayHour` for `survey`, when the app is loaded, then it fails with `settings.unknown`, and the error names
  `survey` and `delayHour`, and suggests `delayHours`
- Given the app has settings for a key that no plugin of the app has, when the app is loaded, then it fails with the same code
- Given `delayHours` is `-1`, or a text that is no whole number, when the app is loaded, then it fails with `settings.invalid_value`. The
  error names the plugin, the setting, where the value came from and what is allowed, and does not show the value
- Given `host` is set nowhere, when the app is loaded, then it fails with `settings.missing`, and the error names `mail-a` and `host`.
  Only a setting that a workspace may set does not stop the app (S-046.1)
- Given all of these mistakes at once, when the app is loaded, then one run names each of them, and no code of a plugin has run
- Given a default that breaks the rule of its own setting, when the app is loaded, then it fails with `plugin.invalid_manifest`

### S-012.2: Change a value without changing the app

As an app developer, I can give one computer other values than another, so that I bring the same app to each.

Acceptance criteria:

- Given the same setting has a default, a value in the configuration, one in a file on the computer and one in the environment, when
  the app is loaded, then the plugin gets the one from the environment. Without that it gets the one from the file, then the one from
  the configuration, then the default
- Given `port` is `2525` as text in the environment, when the app is loaded, then `mail-a` gets the number 2525
- Given a setting that is a list, with values at two of these places, when the app is loaded, then the plugin gets one whole list,
  never a mix of both
- Given the environment holds a misspelled name for a setting of `mail-a`, when the app is loaded, then it fails with
  `settings.unknown`. Everything in the environment that does not claim to be a setting of the app is ignored
- Given the environment or the file names a plugin or a choice of provider, when the app is loaded, then it fails with
  `settings.unknown`: these are the same on every computer. The error says that, and does not call the name
  unknown
- Given a name such as `__proto__` or `constructor` inside a setting's name, at any place, when the app is loaded, then it fails with
  `settings.unknown`, and no other object in the process has changed

### S-012.3: Keep a secret out of the app

As an app developer, I can use a password without writing it into my app, so that nobody finds it there.

Acceptance criteria:

- Given `password` is a reference to a value in the environment or to a file, when `mail-a` asks for the secret, then it gets the value
  that stands there. One line break at the end of a file does not belong to it
- Given `password` is set to a text that is no reference, when the app is loaded, then it fails with `settings.invalid_value`, and the error
  does not show the text
- Given a secret stands in a file that cannot be read within 10 seconds, when the app is loaded, then it fails with
  `settings.secret_missing`, and the reason is "not read in time"
- Given what the reference names is missing or empty, when the app is loaded, then it fails with `settings.secret_missing`, and the error
  names the reference
- Given `host`, which is not secret, is set to a reference, when the app is loaded, then it fails with `settings.invalid_value`: its value
  could be shown somewhere
- Given `mail-a` states a reference as the default of any setting, when the app is loaded, then it fails with `plugin.invalid_manifest`,
  and what the reference names was not read
- Given `mail-a` prints its settings, puts them in a text or turns them into JSON, when I look at the result, then it shows
  `[secret]` in place of the password

### S-012.4: Give a plugin only its own

As an app developer, I can see which plugin gets which value, so that a password goes to nobody by mistake.

Acceptance criteria:

- Given `mail-a` and `survey` have settings, when `survey` looks at what it was given, then it finds `delayHours` and nothing of `mail-a`
- Given `survey` asks for `password`, which it does not state, when it does so, then the call is refused with
  `plugin.undeclared_setting`, and the error names `survey` and the line that is missing
- Given `survey` changes a value that it was given, when any plugin reads its settings afterwards, then it finds the values from the
  time of loading

### S-012.5: Compare two servers

As an app developer, I can tell whether two servers run with the same settings, so that I do not search for a fault in the app.

Acceptance criteria:

- Given two servers with the same settings from different places, when I compare the short mark that each shows for its settings, then
  the marks are equal
- Given one setting differs, when I compare the marks, then they differ
- Given only the value behind a reference differs, when I compare the marks, then they are equal: the mark says nothing about a secret

## Limits

- Kinds of settings: text, number, whole number, yes or no, one of a fixed list, and a list of these. A plugin may give a smallest and a
  largest value or length.
- Settings are checked after the app is resolved and compared with its lock file, and before any code of a plugin runs. A new value needs a new
  start, but not one that a workspace sets (S-046.2).
- A reference to a file names its full path. Nothing else than the environment and files is offered yet.
- Any text from outside the framework, such as a setting's name or a reference, is shown in a report as S-011 says. A value that is
  refused is never shown, wherever it came from.
- Nobody signs in. Whoever can change the app, its files or its environment decides the values.
- This keeps honest mistakes from spreading a secret. Code of a plugin runs in the same process and can read the whole
  environment, whatever it states (FND-05). A plugin can also put a secret that it uses into its own error.
  S-014, "Limits", says when a report leaves that out.

## Both databases

No difference: nothing here needs a database.

## Not included

- Changing a secret while the app runs, and stores of secrets other than the environment and files.
- Settings of the framework itself, such as the address of the database. They follow the same rules when they arrive.
- What a workspace chooses for itself, and secrets that people type in (TRU-01).
- Showing which plugin was given which reference, outside of errors.

## Open questions

None.

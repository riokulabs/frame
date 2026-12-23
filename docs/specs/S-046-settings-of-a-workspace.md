# S-046: Settings of a workspace

Status: accepted

**Built in two stages,** named at each story: Data, and First apps. S-048 adds secrets and addresses.

## Purpose

Forty companies use one app, each in its own workspace. Acme wants another text under its mails. Today somebody else has to change that,
with a new start for all.

The **operator** runs the app and gives values before the start (S-012). A **workspace value** is given while the app runs and counts in
one workspace. A plugin **opens** a setting if it says in its manifest that a workspace may set it. An **address** is every setting that
says where a plugin connects to, so a host and also its port. The **account** of a plugin is its addresses and secrets together. A
plugin that has neither has no account.

In the examples, `mail-a` sends through the account of the operator. It opens `signature`, `sender` and `host`, and not `maxPerHour`.
`survey` opens `delayHours` and has no account. Olga owns Acme, and Ben is an administrator there. Birch is another workspace.

Follows FND-05, FND-09, FND-10, CON-16, S-012, S-022, S-024, S-025 and S-042.

## Stories

### S-046.1: Decide what a workspace may set (Data)

As an app developer, I can limit what a workspace sets, so that nobody changes what is the operator's.

Acceptance criteria:

- Given `maxPerHour`, when anybody sets it for Acme, also Olga, then it fails with `settings.operator_only`. So does `signature` if the
  app closes it. A value that Acme had then stops counting, and counts again if the app opens it again
- Given the app opens a setting that its plugin did not open, when it is loaded, then it fails with `settings.invalid_value`
- Given a plugin opens a setting without describing it, or without saying whether it is part of an address, when the app is loaded, then
  it fails with `plugin.invalid_manifest`
- Given an open setting is required and has no value, or a new version no longer allows the one of Acme, when the app starts, then it
  starts. Sending for Acme fails with `settings.not_set_up`, which names plugin and setting

### S-046.2: Change what is my own (Data)

As an administrator, I can change a value of my workspace, so that I need nobody and disturb nobody.

Acceptance criteria:

- Given Ben has the right to the settings of `mail-a`, when he changes `signature`, then the next mail of Acme has it, on every server
  and without a new start. Birch's does not. Mails with which one can sign in are the exception (S-048)
- Given he lacks that right, when he reads or changes them, then it fails with `access.denied`. No right to records includes it
- Given two wrong values, when he saves, then `settings.invalid_value` names both, and nothing is saved. A text that starts with `env:`
  or `file:` is always wrong: it would read what is the operator's
- Given several things are wrong, when he saves, then only the first of these comes, and names every setting it is about:
  `access.denied`, `settings.operator_only`, `settings.own_account_needed`, `settings.invalid_value`, `data.version_conflict`. So
  `maxPerHour` together with a wrong `signature` gives `settings.operator_only`
- Given two people change a setting at the same moment, when both save, then the second fails with `data.version_conflict`
- Given the operator gave `maxPerHour` a value, when `mail-a` runs for Acme, then it counts. That holds for every setting that is not
  open and no part of an account, and nobody has to share it
- Given the operator gave `host` and `password`, and Acme has no account of its own, when `mail-a` sends for Acme, then the operator's
  account counts, always as a whole. If any part of it is open, the operator has to share the account first. Until then, sending fails
  with `settings.not_set_up`. It never counts beside an address or a secret of Acme's, open or not (S-048)
- Given Acme has no value for an open setting that is no part of an account, when `mail-a` runs for it, then the operator's counts if
  the operator shared that setting, otherwise the plugin's default. Ben sees which, and never the operator's value
- Given Acme uses the operator's account, when Ben sets `sender`, then it fails with `settings.own_account_needed`. On that account, a
  workspace sets only what the operator allowed by name, here `signature`. What it set before stops counting if the operator no longer
  allows it. An address or a secret never fails with this code: with it, Acme begins an account of its own (S-048)
- Given a plugin without an account, when Ben sets `delayHours` of `survey`, then it is saved: nothing is shared, so the operator has to
  allow nothing by name
- Given a change, when Ben reads the history, then it says who changed which setting and when
- Given Ana may read the history of every record and has no right to the settings of `mail-a`, when she reads the history in any way, then no entry about
  them is there, and nothing says that one is missing
- Given a wrong value shuts everyone out of Acme, when the operator removes it on the command line, then they can get in. The value is
  not shown, and the history names the operator

### S-046.3: Understand what I set (First apps)

As an administrator, I can set up any plugin on one page, so that I need no manual.

Acceptance criteria:

- Given any plugin with open settings, when Ben opens the page, then he sees each with its name, description, what is allowed and where
  its value comes from, although its author made no page. HTML in a description is shown as text
- Given a secret is set (S-048), when he looks, then its field is empty and says by whom and when
- Given a wrong value, when he saves, then the reason stands beside its field
- Given he has no right to `mail-a`, when he looks, then it is not there

### S-046.4: Decide what my workspace uses (Data)

As an administrator, I can say which plugins my workspace uses, and in which time zone it lives, so that people see what fits them.

Acceptance criteria:

- Given Ben has the right to it, when he turns `survey` off for Acme, then its actions, collections and added fields are not there for anybody in Acme, on every server. An action of it answers as
  one that does not exist, and a collection or field as one with a wrong name. Birch notices nothing, and no data is deleted
- Given jobs of `survey` wait for Acme, when it is off, then they wait on, and its hooks and subscriptions do not run there. When it is on again, the jobs run, and all that it stored is there.
  Events from the time between are not made up for
- Given another plugin that is on in Acme needs `survey`, or nothing else provides a capability of it that is used there, when Ben turns it off, then it fails with `plugin.still_needed`, which
  names what needs it
- Given `survey` is off in Acme, when Ben turns on `report`, which needs it, then it fails with `plugin.missing_capability`, which names `survey`, and nothing else is turned on. An app that says that
  `survey` starts as off and `report` as on does not load, with the same code
- Given `report` is on in Acme and `survey` is off, when a new version of `report` needs `survey`, then `survey` is turned on in Acme with that release, and the history says why. So a plugin that is on
  always has what it needs. Before the release, the operator sees in which workspaces that happens. Afterwards, everybody in Acme who may turn plugins off is told, because jobs of `survey`
  that waited run then
- Given nobody said anything, when a workspace is created or a plugin is added to the app, then the plugin is on, unless the app says that it starts as off. The app can also say that no workspace
  may turn it off: then it fails with `settings.operator_only`
- Given a plugin says that it protects something, such as the one that asks for a second person before a page is public (S-062.2), when Ben turns it off, then he needs the right to turn off that
  protection too, and it fails with `access.denied` without it. Where the app asks for the protection, it fails with `settings.operator_only`. So nobody gets around a rule by turning off what
  holds it
- Given Ben has that right and last proved who he is more than 10 minutes ago, when he turns such a plugin off, then it fails with `auth.step_up_required`, as for a restriction (S-042.1).
  Turning it on needs no such proof
- Given a grant or a restriction uses a field or a collection of `survey`, when `survey` is off in Acme, then it is as if a release had removed that field (S-025.4): the grant allows nothing, and the
  restriction refuses, also where the condition asks for an empty field. The same holds within a larger condition. So turning a plugin off never opens a record. Ben sees beforehand which roles and
  restrictions that concerns
- Given Ben sets the time zone of Acme to `Europe/Berlin`, when somebody asks for "due today", then that day counts (S-050.1). A new workspace has `UTC`, and it is never empty. A zone that does
  not exist fails with `settings.invalid_value`
- Given somebody without the right to it, when they change the name, the time zone or a plugin of Acme, then it fails with `access.denied`. An agent, a token or an account for a service gets
  `access.person_only`
- Given any of this was changed, when somebody with the right to it reads the history, then it says who changed what, and when

## Limits

- **A workspace** has one name of 1 to 100 characters and one time zone. Its languages come with the spec on languages.
- **A plugin that protects something and does not say so** can be turned off by whoever may turn plugins off. The app can forbid it for each plugin.
- **A job that waits because its plugin is off** is not due, so it raises no alarm (S-057.3).
- **Data of a plugin that is off** is still found when a person's data is exported or erased. What `onDelete` says of its links still holds, unlike for a disabled plugin
  (S-023.3), because the tables are the same for all workspaces. If such a link keeps a record from being deleted, the error names the plugin that is off.

- **Assumed for version 1:** one provider of each capability for the whole app (FND-09), so workspaces differ only in accounts and
  values. Single members have no accounts.
- Until S-048 is built, every address and every secret counts as not open, although its plugin opens it. Only then is a plugin noticed
  that wrongly says that a setting is no address.
- An operator who allows `sender` on a shared account lets Acme write in Birch's name. So loading the app gives the warning
  `settings.open_on_shared_account` for each setting that is allowed there.
- Code of a plugin can go around these rules (FND-05).

## Both databases

No difference.

## Not included

- Secrets, addresses and accounts of a workspace (S-048), who gets a right (S-042), and signing in through a company (S-045).
- Choosing the plugins of the app (S-011), and what each person prefers.

## Open questions

None.

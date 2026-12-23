# S-073: Use a field that a plugin adds

Status: accepted

Decisions used: DAT-05, DAT-06, DAT-45, CON-16 (Agreed); FND-13, DAT-46, EVO-08 (Recommended)

**One measurement is missing:** how long writes stand still on a Galera cluster while such a field is added (ADR 4). It has to be done before the first release. Nothing here waits for it.

## Purpose

The help desk takes the plugin `csat`, which asks customers how content they are. It adds one field to `ticket`: `skip`, for a ticket whose customer should not be asked. Ana wants to set
it where she works on the ticket, and find all tickets that have it. It should feel like a field of the app, and leave no hole when the plugin goes.

S-021.5 and S-021.6 say what a plugin may add, and how much. S-025.3 says that nobody has a right to it before a role names it. This spec says what happens then.

An **added field** is one that a plugin adds to a collection of another owner. Outside, it is called `csat_skip`: the key of the plugin, an underscore, and its name.

## Stories

### S-073.1: Get it without a surprise

As an app developer, I can take a plugin that adds a field, so that nothing of my app changes before I say so.

Acceptance criteria:

- Given a million tickets, when I enable `csat` and plan, then the migration has the new field, with `csat` as its owner (S-023). While it runs, people go on working (S-027)
- Given tickets from before, when the migration is done, then `csat_skip` is empty there, also if it has a default. A new ticket gets the default
- Given no role names `csat_skip`, when anybody reads, lists, creates or changes a ticket, then it works as before, and each answer has the same values.
  Only where an answer names what the person may not read (S-025.2), `csat_skip` is named too: a name is no secret, and what is in it stays hidden
- Given I check the app, when a plugin adds fields and no role names them, then a hint names the plugin and its fields. It is no error
- Given a role names `csat_skip`, when its holder reads the description of the app for other programs, then the field stands there, with its type and its plugin

### S-073.2: Work with it as with any other

As a member, I can read, set and find by the field, so that I need not know who made it.

Acceptance criteria:

- Given Ana's role names the field for reading and changing, when she creates or changes a ticket with it, then it is saved in one step with the fields of the app, or nothing is
- Given her role names it for reading alone, when she sends it, then it fails with `access.field_denied`, also with the value that it already has
- Given a value that does not fit the field, when she sends it, then it fails with `input.invalid`, which names `csat_skip`
- Given she may read it, when she filters or sorts by it, then it works as for a field of the app. If she may not, on every ticket or on
  some, then it fails with `access.field_not_readable`, as for a field of the app (S-025.2)
- Given Ana changed `csat_skip`, when Ben then saves the same ticket with the version from before, then it fails with `data.version_conflict`: a ticket has one version
- Given it was changed, when somebody who may read it reads the history, then it says who changed it, from what to what. For everybody else the entry does not show it
- Given a state in which the app locks the ticket, when Ana changes `csat_skip` there, then it fails as for a field of the app
- Given code of the plugin changes the field on a ticket, when it runs, then it needs the right to do so, and the plugin says beforehand that it writes it. Nothing reserves the field for the plugin:
  whoever has a role that names it can set it

### S-073.3: Let the plugin go, and come back

As an app developer, I can disable the plugin, so that my tickets work without it, and nothing is lost.

Acceptance criteria:

- Given `csat` is disabled, when Ana reads, creates or changes a ticket, then it works, and `csat_skip` is not there. Whoever names it gets the answer for a field that does not exist
- Given a role of the app names `csat_skip`, when I disable `csat` and check the app, then it fails, and names the role and the field. A role that an administrator made stays: its
  grant allows nothing, a restriction with the field refuses, and the app reports both (S-025.4)
- Given `csat` comes back, when the app starts, then each ticket has the value that it had. A ticket from the time between has none, also if the field has a default
- Given a workspace turns `csat` off for itself, when its people work, then the first criterion holds for them alone (S-046.4)
- Given disabled plugins left fields in `ticket`, when I plan a migration that adds more, then the plan says how many are still there, and from which plugin: they do not count
  towards the limit, but the table still carries them

## Limits

- **How many:** at most 20 for each collection, from all enabled plugins together. The app can allow more (S-021.6).
- **Which collections:** any of the app or of another plugin that is not closed or append-only (S-021.5). Not those of the core.
- **When two plugins add to one collection,** their fields cannot have one name, because each starts with its own key. One plugin sees the field of another only if its role names it.
- **If several errors apply,** the order is that of S-049: nothing here adds an error of its own.
- **Personal data in a hidden field** is still there. Whoever erases a person has to reach it too, which the spec on that has to say.

## Both databases

No difference in what people see. How a field is added while people work is in S-027.

## Not included

- Deleting what a disabled plugin left behind, for good (EVO-08). Until then it stays.
- Hiding an added field that is enabled, or giving it another name.
- Fields that the app adds to a collection of a plugin, and fields that a workspace makes for itself.
- A field that only the code of its plugin may write: there is none (DAT-46).
- Where the field stands on a screen.

## Open questions

None.

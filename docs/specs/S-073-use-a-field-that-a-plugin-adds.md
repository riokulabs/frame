# S-073: Use a field that a plugin adds

Status: accepted

Decisions used: DAT-05, DAT-06, DAT-45, CON-16 (Agreed); FND-13, DAT-46, EVO-08 (Recommended)

**One measurement is missing:** how long writes stand still on a Galera cluster while such a field is added (ADR 4). It has to be done before the first release. Nothing here waits for it.

## Purpose

The help desk takes the plugin `csat`, which asks customers how content they are. It adds one field to `ticket`: `skip`, for a ticket whose customer should not be asked. Ana wants to set
it where she works on the ticket, and find all tickets that have it. It should feel like a field of the app, and leave no hole when the plugin goes.

S-021.5 and S-021.6 say what a plugin may add, and how much. S-025.3 says that nobody has a right to it before a role names it. This spec says what happens then.

Other plugins cannot know the names of my collections: one that notes when somebody has checked a page works for whatever I want checked. There, I name them (S-073.4). In the examples, `review` adds the field `review_checkedAt` to the
collections that I name, and forgets its value when a text changes that I name too.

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

### S-073.4: Say what a plugin works for, and what it may do there

As an app developer, I can name the collections or fields for which a plugin works, so that it fits an app that its author has never seen, and does no more there than I have read.

Acceptance criteria:

- Given I name `page` and write down each thing that `review` does there, when I migrate and start the app, then pages have the field, and every other collection is as before. The things are: read, create, change, delete, listen to events, join in when
  a field changes, add fields, and have records that belong to mine (S-068.7). To read and change the fields that it added itself belongs to adding them
- Given I have said nothing for `review`, or for one of several things that it works on, when the app is checked or started, then it fails with `plugin.names_missing`. The error says what it is for, what `review` would do there, and shows the lines to write. If it reads whole
  records, the error says that this means every field, also prices and what is personal
- Given `review` wants to do something that I did not write down, when the app is checked or started, then it fails with `access.needs_yes`, which names the plugin and this thing. That holds for a new version too, also after I have locked the app again (S-013)
- Given I wrote down only that `review` adds fields, when it runs, then it can read and change the field that it added, and nothing else of my pages. When a new version wants to read or change what I or my people wrote there, then that is another thing, and the app fails with `access.needs_yes` until I have written it down, also after I have locked it again
- Given I wrote down something that `review` does not want, when I check, then a warning says so
- Given I name a collection that does not exist, when I check, then it fails with `schema.unknown_collection`. Given one of `review` itself, one of the core, a global one, or a field of a type that it does not take, then with `plugin.cannot_work_on`. Given the same name twice, or
  something that `review` does not know, then with `app.invalid_config`. A closed collection stays closed (S-021.5). Each error names the plugin and my line
- Given a plugin says of itself less or more than its code does with my collections, when the app is checked or started, then it fails with `plugin.manifest_mismatch`
- Given the names stand in a variable of one server, when it starts, then they do not count: all servers have the same tables
- Given Tom may change only the title of a page, when he sends a price through a plugin that saves what it gets, then it fails as it would without the plugin, and nothing is saved. The same holds when he creates or deletes a page through it, and for a condition: if he may change the pages of his team, he changes no other one through a plugin, and moves none to another team. The one exception are fields that
  the plugin itself has added: there, the right to its action is enough
- Given somebody sends a plugin the ID of a record in a collection that I did not name for it, when it looks for the record, then the answer is `data.not_found`, the same as for one that is hidden, in the trash or was never there. Given they send the name of such a collection, then it fails with
  `input.invalid`, the same as for a name that does not exist

### S-073.5: Name another one, or take a name out

As an app developer, I can change for which collections a plugin works, so that no value gets lost or lands in the wrong place.

Acceptance criteria:

- Given `review` works for `page`, when I name `post` too, then that is a migration like any other (S-023), and each page still has the value that it had
- Given I take `post` out, when it is done, then `post` is as if the plugin were disabled (S-073.3): the field is hidden there with its values, and the plugin does nothing more with posts. `page` stays as it is
- Given I name `post` again, when it is ready, then each post has the value that it had, and never one of a page
- Given a role of the app names a field that is hidden by this, when I check, then it fails, and names the role and the field, as in S-073.3

### S-073.6: Let one plugin show what another one brings

As a plugin author, I can leave something for another plugin, such as a panel for an admin, so that the two fit together although neither knows the other's code.

Acceptance criteria:

- Given `sla` leaves a panel with the field `sla_due` of `ticket` for `admin`, when both are enabled, then `admin` gets the panel and hears that it is from `sla`. The app itself can leave one too
- Given `admin` is not enabled, when the app starts, then nothing happens
- Given `sla` leaves it for versions of `admin` that do not fit the one that is there, when the app starts, then it works without this panel, and the warning `plugin.addition_left_out` names both
- Given the version fits, when `admin` takes no such thing, or the panel has a wrong form or names a field that does not exist, then the app does not start: `plugin.invalid_addition` names `sla` and the place
- Given Tom may not read `sla_due`, when he opens the ticket in `admin`, then the panel gives him no right to it
- Given several plugins leave panels, when the app runs on several servers, then `admin` gets them in the same order everywhere: those of the app first, then by the keys of the plugins
- Given an update of `sla` leaves something else, when I lock the app, then I see it in the difference (S-013.1)

## Limits

- **How many:** at most 20 for each collection, from all enabled plugins together. The app can allow more (S-021.6).
- **Which collections:** any of the app or of another plugin that is not closed or append-only (S-021.5). Not those of the core.
- **When two plugins add to one collection,** their fields cannot have one name, because each starts with its own key. One plugin sees the field of another only if its role names it.
- **A named collection is named as a whole.** A field that I add to `page` later can be read by a plugin that may read pages, without another yes.
- **How many names:** at most 100 for each thing that a plugin asks for.
- **Work without a person,** such as a job, has the rights of the plugin alone, for all that I wrote down. It has to ask itself what a person may do. The same holds for a plugin that shows a page to people.
- **What a plugin leaves for another one:** at most 200 entries in one list, and 1,000 characters in one text. It is text of a stranger for whoever shows it.
- **If several errors apply,** the order is that of S-049. What S-073.4 adds comes before the schema is merged, but for `schema.unknown_collection`.
- **Personal data in a hidden field** is still there. Whoever erases a person has to reach it too, which the spec on that has to say.

## Both databases

No difference in what people see. How a field is added while people work is in S-027.

## Not included

- Deleting what a disabled plugin left behind, for good (EVO-08). Until then it stays.
- Hiding an added field that is enabled, or giving it another name.
- Records of a plugin that belong to a record of the app (S-068.7).
- Fields that the app adds to a collection of a plugin, and fields that a workspace makes for itself.
- A field that only the code of its plugin may write: there is none (DAT-46).
- Where the field stands on a screen.

## Open questions

None.

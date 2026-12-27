# S-073: Use a field that a plugin adds

Status: accepted

Decisions used: DAT-05, DAT-06, DAT-45, CON-16 (Agreed); FND-13, DAT-46, EVO-08 (Recommended)

**One measurement is missing:** how long writes stand still on a Galera cluster while such a field is added (ADR 4). It has to be done before the first release. Nothing here waits for it.

## Purpose

The help desk takes the plugin `csat`, which asks customers how content they are. It adds one field to `ticket`: `skip`, for a ticket whose customer should not be asked. Ana wants to set
it where she works on the ticket, and find all tickets that have it. It should feel like a field of the app, and leave no hole when the plugin goes.

S-021.5 and S-021.6 say what a plugin may add, and how much. S-025.3 says that nobody has a right to it before a role names it. This spec says what happens then.

Other plugins cannot know the names of my collections: one for drafts works for whatever I want drafts of. There, I name them (S-073.4). In the examples, `drafts` works for collections, and I name `page`. `languages` works
for fields, and I name `page.title`. A **draft** is a record of `drafts` that belongs to a page.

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

### S-073.4: Say what a plugin works for

As an app developer, I can name the collections or fields for which a plugin works, so that it fits an app that its author has never seen.

Acceptance criteria:

- Given I name `page` for `drafts`, when I plan, migrate and start the app, then pages can have drafts, and every other collection is as before. A second collection that I name later is a migration like any other (S-023)
- Given I name `page`, when the app starts, then I have agreed by that to all that `drafts` says it does there, and need no second yes. `check` says it in one sentence: which collections, what it does there, and whether it can read personal fields. Every
  other collection needs the yes that it needed before
- Given I name nothing for `drafts`, or leave out one of several things that it asks for, when the app is checked or started, then it fails with `plugin.names_missing`, which says what it is for and shows the line to write
- Given I name a collection that does not exist, then it fails with `schema.unknown_collection`. Given one of `drafts` itself, one of the core, a global one, or for `languages` a field of a type that it does not take, then with `plugin.cannot_work_on`. Given the same name twice, or something for
  which the plugin does not ask, then with `app.invalid_config`. A closed collection stays closed (S-021.5). Each error names the plugin and my line
- Given the names stand anywhere but in the configuration of the app, such as in a variable of one server, when it starts, then they do not count: all servers have the same tables
- Given `drafts` tries to read or change a collection that I did not name, when it runs, then it gets the same answer as for a record that does not exist
- Given a new version of `drafts` wants to do more with my pages, such as delete them, write them in one more action, or keep a page from being deleted, when the app starts, then it fails until I have locked it again, and the difference names the plugin and what is new (S-013). The names alone
  are no yes to what comes later
- Given Ben may edit pages and has no right to drafts, when he reads or changes a page, then it works as before, and nothing tells him that it has a draft
- Given a page has drafts, when Ben deletes it, then he needs no right to them, and they go into the trash with it. When the page is restored, they are back. When it leaves the trash for good, so do they (S-049.3). A draft that was deleted before the page stays deleted
- Given somebody makes a draft of a page while Ben deletes it, when both are done, then no draft is there without its page

### S-073.5: Take a name out again

As an app developer, I can stop a plugin from working for one collection, so that I lose nothing without knowing it.

Acceptance criteria:

- Given `languages` added a field to `page` and to `post`, when I take `post` out, then `post` is as if the plugin were disabled (S-073.3): the field is hidden there, and the plugin does nothing more with posts. `page` stays as it is
- Given I name `post` again, when it is ready, then each post has the value that it had, and never one of a page
- Given `drafts` works for `page` and `post`, and pages have drafts, when I take `page` out and plan, then the plan says that the drafts of pages would be lost, and finishing needs a yes (S-023.3). Without the yes, nothing changes. Drafts of posts stay
- Given I had said yes, when I name `page` again, then the pages are there without these drafts
- Given I disable the whole plugin instead, when it is done, then no draft is lost: they are hidden, and come back with it (S-023.3)
- Given a role of the app names a field that is hidden by this, when I check, then it fails, and names the role and the field, as in S-073.3

## Limits

- **How many:** at most 20 for each collection, from all enabled plugins together. The app can allow more (S-021.6).
- **Which collections:** any of the app or of another plugin that is not closed or append-only (S-021.5). Not those of the core.
- **When two plugins add to one collection,** their fields cannot have one name, because each starts with its own key. One plugin sees the field of another only if its role names it.
- **What goes along counts.** The drafts of a page count towards the 500 records of one action (S-049). So a plugin with very many records for one page can keep it from being deleted at once.
- **A named collection is named as a whole.** A field that I add to `page` later can be read by a plugin that may read pages, without another yes.
- **How many names:** at most 100 for each thing that a plugin asks for.
- **A plugin that shows a page to people** has to ask whether they may see it. Its own right to read says nothing about them.
- **If several errors apply,** the order is that of S-049. What S-073.4 adds comes before the schema is merged, but for `schema.unknown_collection`.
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

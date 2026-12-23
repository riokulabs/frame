# Key flows and plugin screens

These flows are the hard cases that the components must handle. The rules for plugin screens follow, so that a screen from any author behaves the same way.

## Record list and saved views

1. Conditions read as a sentence: "Where Depot is any of Eastgate, Millrace". The same editor serves views, access rules and automation (DAT-11).
2. Changing a condition does not change the saved view. The bar says it differs and offers "Save for me", "Save for everyone" if allowed, and "Reset".
3. Live changes mark rows and show a count. Rows stay as they were until the person refreshes (DSN-12).
4. A bulk button states its real reach: "Reschedule 2 of 3". The reason for the third is beside it.
5. "All that match" is a separate, explicit choice that opens a dry run.

## Editing with a version conflict

1. The save is refused, and the form compares three copies (EXP-09).
2. Fields changed only by others are taken in and labeled with their source.
3. List additions from both sides are kept, because they are add operations (DAT-06). Nested blocks are compared by ID.
4. A field changed by both shows both values side by side, the value they started from, and who made each.
5. Long text offers "Combine both and edit" only if the changes do not overlap.
6. Save stays unavailable, with the reason beside it, until each conflict has a choice.
7. If a newer version arrives meanwhile, choices already made remain. Only new conflicts are added.

If the record was deleted, the form keeps the text and offers "Copy my text" and, if allowed, "Restore the record".

## Schema change

Version 1 has the local builder. The hosted builder with a Git writer comes later and appears only in the system workspace, since all workspaces share the schema (EXP-02, EXP-11).

1. Edit a field. The panel shows the old value beside each changed setting.
2. The builder asks about existing records before it plans anything. Locally it says that it cannot know production counts.
3. The preview shows deployment steps, SQL for both engines, what is affected and until when it can be undone.
4. A rename shows only a model change, because the column keeps its name. A type change is refused for now ([S-023](../../specs/S-023-plan-a-migration.md)); the plan is a new column (DAT-27).
5. "Write 3 files" updates the one unfinished migration. Finishing it is a separate step before merge (DEV-06).
6. Later, "Open pull request" replaces it. The screen then follows checks, merge and "Live in production".

Removing a field requires its name to be typed. If the target branch moved, the builder replays the operations and shows only real clashes.

## Explain access

1. Ask in one sentence: person, action, field, record.
2. The answer comes first, as a full sentence.
3. A vertical path follows the real order: denied by default, grants, restrictions, owner limits. A solid line passed and a broken line stopped. The added "has a value" test is shown.
4. "What would change the answer" lists options with their wider effect. It offers only grants that the viewer may hand out (AUT-11).
5. The same question is available as an `fw access explain` command and as a test.

People without the right to see roles get only "Your roles do not include this" and a request button. They never learn about a record they cannot read.

## Draft, release and publish

1. The header names the layer being edited and what readers see now.
2. "Publish" opens a list of what will go live, including linked records that are still drafts.
3. A release shows each entry's result and any clash with another release.
4. A scheduled time shows its zone. Entries changed after approval need another review.
5. After publishing, the message links to the live record and offers "Put back the previous version".

## Workspaces and the operator

1. The switcher groups workspaces and always lists the system workspace apart from them.
2. Switching moves to another address. The new screen opens fresh, and no filter, selection or unsaved form crosses over.
3. The system workspace has the inverted bar and different navigation, with no record screens.
4. Planned: opening tenant data requires a support grant: reason, length and workspace. A second, permanent strip then shows the reason, the time left and "End access".
5. Two tabs in different workspaces have different titles and tab icons.
6. Non-production environments always show their name, also on small screens.

## Agent activity and approval

1. The inbox lists held requests first, then finished, declined and refused ones.
2. The plan shows exact changes, effects that follow, and what the dry run did not contact.
3. If a record changed, the plan is run again without it. Approval covers only the plan on screen (AIN-06).
4. Unticking a row also makes a new plan before the button returns.
5. The screen says why this person may approve. People may approve requests from their own agent, unless the action demands a second person (AUT-13).
6. Declining asks for a reason, which the agent receives.
7. "Pause this agent" is always one step away.

## Plugins

Enabling is a deploy, so production shows no install button (FND-15).

1. In development, a plugin page states what it adds, what it may access, its tables and its publisher.
2. Clashes, such as two editors for one field type, must be resolved before the change is written.
3. In a workspace, an admin only turns the feature on or off.
4. Removal lists what stops working and says that data is kept. Purge is separate and later (EVO-08).

## First run

1. A one-time link opens the admin, with no default password.
2. The first screen shows three things: the schema file, its records and a working API request.
3. Changing a field and seeing the form update is the first task.
4. Sample data is labeled and can be removed in one step.

## Consistent plugin screens

| Rule                                                         | How it is checked                   |
| ------------------------------------------------------------ | ----------------------------------- |
| Use declared contributions before custom code                | Report in `fw plugin check`         |
| Use semantic tokens, no literal colors, fonts or pixel sizes | Style lint, error                   |
| No global selectors, no `!important`, no positive tab order  | Lint, error                         |
| Every control has a name; contrast and roles are valid       | Automated accessibility test, error |
| All eight required states exist                              | Test renders each one, error        |
| Works in light, dark, three densities and at 320 px          | Image comparison, warning           |
| At most one filled button; no own dialog or message system   | Lint, warning                       |
| Names the plugin in errors and settings                      | Test, warning                       |
| Text is in message files                                     | Lint, error                         |

A mount-based screen in another framework receives the tokens as CSS variables, but lint cannot see all of it. It is reported as "not fully checked".

Reviewers then ask five questions that tools cannot answer:

1. Does the screen say what will happen before it happens?
2. Can the task be finished with the keyboard alone?
3. Are the reason and the next step shown when something is blocked?
4. Are the words the same as in the rest of the application?
5. What does a person lose if this fails halfway?

## Depends on

- DAT-06, DAT-11, DAT-27, EXP-09: versions, conditions, schema changes and conflicts.
- EXP-02, EXP-11, DEV-06: builder modes and pending migrations.
- AUT-11, AUT-13, AUT-14: safe grants, self-approval and explain.
- AIN-06, AIN-07: exact approval and dry run.
- TEN-03: system workspace.
- FND-15, EVO-08: enabling and removing plugins.

## Affects

- DEV-11: `fw plugin check` gains the rules above.
- Identity: support grants need a reason, a length and an end action.
- EXP-04: slots pass state, density and theme to a plugin.
- AIN: a changed selection must create a new plan.

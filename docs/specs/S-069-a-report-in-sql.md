# S-069: A report in SQL

Status: accepted

Decisions used: DAT-01, DAT-09, AUT-01, AUT-02, AUT-03, TEN-01, CON-16 (Agreed); DAT-16, DAT-20, AUT-06, AUT-08 (Recommended)

## Purpose

Every Monday, Ben wants to know how many days it took each team to close its tickets, beside the week before. The totals of S-050 cannot compare two weeks or work with the
difference of two times. Today the app developer would open a connection of their own. Then nothing keeps the workspaces apart, and everybody sees everything.

A **report** is one SQL text that belongs to the app. It says which fields of which collections it uses, what can be put in, and which columns come out. **It works on what the person who asks
may read, and on nothing else.** So it cannot show more than a list can.

The app is that of S-025. Ana may read the tickets of team Red, but not `billingNotes`. Ben may read all tickets. Carla may read all tickets, and
`margin` only on those of her team. Ticket B belongs to team Blue. The report `closing-times` uses `team`, `openedAt` and `closedAt` of `ticket`, and `name` of `customer`.

## Stories

### S-069.1: Write a report

As an app developer, I can write a report in SQL, so that I need no way around the framework.

Acceptance criteria:

- Given `closing-times`, when Ben runs it for a week, then he gets its rows, with the names and types of the columns that it promises. An exact amount comes as exact as from a list (S-017)
- Given its SQL uses the names of collections and fields as they stand in the schema, when a migration renames a table or column inside the database, then it still runs
- Given its SQL names a field or collection that the report does not list, or a table of the framework or of the database itself, when the app starts, then it fails with
  `report.undeclared`, which names the report. No person has to run it first
- Given its SQL is wrong, or gives other columns than promised, when the app starts, then it fails with `report.invalid`. If a wrong type shows only while it runs, that is `report.failed`
- Given a report lists a field that does not exist, or a field that holds a secret, when the app is checked, then it fails with `report.invalid`. That needs no database
- Given a value that Ben puts in holds SQL, when the report runs, then it is only a value. No part of the SQL can be put together while the app runs
- Given a value of the wrong type, when it is put in, then it fails with `input.invalid`, and nothing is read

### S-069.2: Learn nothing that I may not read

As a member, I can rely on it that a report is no back door, so that what is hidden from a colleague stays hidden.

Acceptance criteria:

- Given Ana runs `closing-times`, when she gets it, then each row, number and average is what it would be if ticket B did not exist. Restrictions count too. Nothing tells that something was left out
- Given a report uses `billingNotes`, for whatever, also only to sort or to count, when Ana runs it, then the whole report fails with `access.field_not_readable`, which names the
  field, and nothing is read. It is never empty in its place: a wrong number would look like a right one
- Given a report uses `margin`, when Carla runs it, then it fails in the same way, although she may read the field on some tickets
- Given a Red ticket has a customer whom Ana may not see, when the report joins tickets with customers, then that customer is not there. The ticket shows no ID in its place, and
  the SQL can tell "unavailable" from "has none"
- Given a value in ticket B would make the SQL fail, such as a division by zero, when Ana runs the report, then she gets the same as if ticket B did not exist
- Given the SQL fails, when the answer comes, then it is `report.failed`, with nothing of the database's text. The log names the report and the kind of the error, and no value
- Given no role gives Ana the right to the report itself, when she runs it, then it fails with `access.denied`. That right alone lets nobody read a ticket
- Given an agent or a token runs a report for Ana, when it gets it, then it holds what both may read
- Given Ana loses a role, when she runs the report again, then today's rights count
- Given a report must not leave anything out, such as one for the tax office, when the app developer says so, then it fails with `access.denied` for everybody who may not read every
  record that it uses, whether one is hidden or not
- Given a ticket was deleted, when the report runs, then it is not there, as in a list

### S-069.3: Stay in one workspace

As an app developer, I can write a report without a thought for other customers, so that a forgotten condition is no leak.

Acceptance criteria:

- Given Acme and Birch have tickets, when a report without any condition runs for Acme, then it covers Acme alone. That holds for each part of the SQL, also inside brackets and behind a `union`
- Given the leak test of S-024.2, when it runs, then it tries every report with both workspaces, and names one that it could not try

### S-069.4: Change nothing and slow nobody down

As an operator, I can rely on it that a report only reads, so that a mistake in it costs a report and not the data.

Acceptance criteria:

- Given SQL that would change a record, a table, a counter, a setting or a file, or hold a lock, when the app starts or the report runs, then it is refused, and everything is as before. So is more than one
  statement
- Given a report takes longer than 5 seconds in the database, or 60 in a job, when the time is over, then it fails with `data.query_too_slow`, and the database no longer works on it
- Given more than 1,000 rows, when the report runs, then it fails with `data.query_too_large`. Nothing is cut off in silence
- Given reports use up all that is set aside for them, when somebody saves a ticket, then that is not slower because of it. Further reports get `system.busy`

## Limits

- **1,000 rows, 50 columns and 100 reports** in an app are proposals.
- **Where it can be run:** from the code of an action, and over REST by its name. The description of S-043.1 has it, without its SQL. Nobody sends SQL from outside.
- **It may lag behind** if the app reads from a copy of the database, unless the report has to be current (S-050.2).
- **What the time tells:** a report can take longer because of records that are hidden. That holds for a list too.
- **A collection whose reading has to be noted record by record** (S-080.1) cannot be used in a report. The check says so with `report.invalid`: a sum does not tell whose records are in it.
- **The access record** counts a report as one that was read, with its name and the number of rows.
- **Two people can get two numbers.** Whoever passes a report on should say for whom it was run. The report gives no hint, because that would tell of hidden records.
- **If several errors apply,** the order is `access.denied`, `input.invalid`, `access.field_not_readable`, `data.query_too_large`, `data.query_too_slow`, `report.failed`.

## Both databases

A report is written for the database that the app runs on, and an app can have a text for each. Without one for the database in use, the app does not start: `report.invalid`. Order of texts, dividing whole
numbers and working with times differ. All of S-069.2 to S-069.4 holds on both.

## Not included

- A report that shows a person more than they may read, such as the average of all teams for Ana. It needs a rule for how few records a number may stand for.
- Reports of a plugin: it would have to know the database of every app.
- SQL that a member writes, and a tool to put reports together.
- Changing data in SQL, and SQL inside an action's own change.
- Comparing workspaces (TEN-11), global collections and old versions from the history.
- Keeping results, pages for more rows, and files such as CSV.

## Open questions

None.

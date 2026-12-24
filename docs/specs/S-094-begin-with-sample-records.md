# S-094: Begin with sample records

Status: accepted

Decisions used: BEH-01, AUT-01, DEV-01, DEV-04

## Purpose

Tom's new app works, and its first list is empty. So he types in customers and tickets by hand, and again each time that he empties his
database. Eva, his colleague, gets the app and has none of them.

**Sample records** are invented records that belong to the files of the app. They are **loaded** into a database that is for development. A
**sample person** is a member who is invented too, with the roles that the files give them. The example is `ticket` of RFC 1, with 12 tickets of
the teams Red and Blue. Ana may read those of Red, and Ben all.

## Stories

### S-094.1: See something at the first look

As an app developer, I see records in a new app at once, so that I can tell that it works.

Acceptance criteria:

- Given a new app (S-032.5), when I develop for the first time (S-090.1), then its sample records are there before the app answers, and the
  output says how many of each collection
- Given I wrote a new sample ticket, when I load the samples with a command, or develop the next time, then it is there
- Given an app without sample records, when I develop, then that is no error
- Given a sample ticket names the sample customer "Bakery", when both are loaded, then the ticket belongs to this customer, whichever of the two
  stands first in the files

### S-094.2: Have the same as my colleague

As an app developer, I can load the samples as often as I like, so that everybody has them, and nobody has them twice.

Acceptance criteria:

- Given the samples are loaded, when I load them again, then nothing has changed, and the output says so
- Given loading was stopped after 5 of 12 tickets, when I load again, then there are 12
- Given two loads begin at the same moment, when both have ended, then there are 12, and one of them may have failed with `cli.busy`
- Given I changed or deleted a sample ticket by hand, when I load again, then it stays as I left it. Each sample is made once in a database
- Given somebody changed a sample in the files that is loaded already, when I load again, then my record stays, and the output names the sample
- Given I want all of them as they are in the files, when I empty the database (S-032.4) and load, then I have exactly those
- Given Eva has an empty database and the same files, when she loads, then she has the same records, people and roles as Tom. IDs and times may
  differ

### S-094.3: Look through the eyes of another person

As an app developer, I can use my app as Ana and then as Ben, so that I see whether my roles are right.

Acceptance criteria:

- Given I develop, when the samples are loaded, then the window shows a link for each sample person, with their name and roles
- Given I open the link of Ana, when I ask for the tickets, then I get those of Red. With the link of Ben, I get all 12
- Given such a link, when the app has stopped, then it no longer works. The next time, there are new ones
- Given a sample person, when anybody tries to sign in as them with a password, then it fails as for an address that nobody has. No password
  stands in the files, and there is none
- Given a sample person whose address does not end in `example.com`, `example.org` or `example.net`, when the project is checked or the
  samples are loaded, then it fails with `input.invalid`, and nothing is saved: any other address may belong to somebody

### S-094.4: Trust what I see

As an app developer, I know that a sample record came in like any other, so that it does not show something that my app would refuse.

Acceptance criteria:

- Given a sample ticket without a subject, when it is loaded, then it fails with the error that a person would get, which also names the file and
  the sample. This ticket is not saved, and neither is a sample that names it. All others are, and the command ends with a failure
- Given such a mistake while I develop, when the rest is loaded, then the app runs, and the output has the error. After the correction, only
  what is missing is loaded
- Given a sample says that Ana creates a ticket for the team Blue, when it is loaded, then it fails with `access.denied`: her roles hold here too
- Given a closed ticket among the samples, when it is loaded, then it was created and then closed, through the transition. A managed field
  cannot be set
- Given a loaded ticket, when I read its history, then it says "sample records", and the person if the sample names one
- Given a hook of the app or a plugin sends a mail or calls another program when a ticket is created, when samples are loaded, then nothing goes
  out, also not later, and the output says how many did not

### S-094.5: Keep them out of a real app

As an operator, I know that nobody can load invented customers into my app, so that a wrong window costs nothing.

Acceptance criteria:

- Given a target that is marked as production, or does not say what it is, when somebody loads samples, then it fails with
  `cli.production_target`, whatever the options, and the database was not asked
- Given such a target, when the app starts, then it loads none
- Given a database with sample records, when an app starts in production on it, then it starts, and log and state have a warning with their number
- Given the same, when anybody comes as a sample person, with a link or in any other way, then they do not get in

## Limits

- **In a `test` target** (S-057), samples can be loaded with the command, but there are no links: others reach this server.
- **Files with samples are part of the app,** and everybody who has it reads them. So no real person and no secret belongs there. The framework
  cannot see whether a name is invented.
- **The output has numbers, the names of samples and the errors,** and no values of records. Text from a file is shown as S-020 says.
- **A mistake in a sample** never keeps the app from running or beginning anew, other than one in the rest of the files (S-090.2).
- **A sample person who is an owner** does not count when somebody asks for the link of the first owner (S-059.1).
- **They go into one workspace.** An app that allows more needs its name with the command, and loads none by itself.
- **Records of plugins** can be samples of the app, like its own. What a plugin brings by itself is not loaded.
- **Meant for tens of records,** to look at. No target for speed.
- Loading runs code of the app and its plugins, as starting it does.

## Both databases

The same.

## Not included

- What a real app needs from its first day, such as a list of countries.
- Bringing in records from elsewhere, and many records to measure with.
- Records for automatic tests.
- Making samples out of the records in a database.
- Records that look old: their times are those of loading.
- A copy of the real database (S-086).

## Open questions

None.

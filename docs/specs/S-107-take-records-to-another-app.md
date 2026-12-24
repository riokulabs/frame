# S-107: Take records to another app

Status: accepted

Decisions used: BEH-01, AUT-02, AUT-03, DAT-03, DAT-05, DAT-06, DAT-08, CON-03 (Agreed); DAT-37, DEV-03, TRU-06 (Recommended)

## Purpose

Eva wrote 40 help articles in the app on the test server. Now they shall be in the one that customers use. Tom wants 5,000 tickets on his computer, to see whether his list is still quick. Mara has a table of customers from the old system. Today each needs a script that makes every record again: with new IDs, so that every link has to be mended by hand.

Commands of the **command line** (S-032) do it. Records are **taken** from one place and **brought** to another. A **place** is a **file**, the app in this folder, or an app at an address. **The person** is the member, or the account of a service, for whom it is done. The examples are `article`, and `customer`, to which articles link.

## Stories

### S-107.1: Take records out

As an app developer, I can take records into a file, so that I can keep them or carry them to another app.

Acceptance criteria:

- Given I name collections, or all, and a person, when it ends, then the file has every record of them that the person may read, with ID, links, languages and the files that belong to it (S-058), and the answer says how many of each collection
- Given a question as in S-050 for a collection, when I take it out, then only the records that fit are in the file. With the option for linked records, those that they link to are there too, over as many steps as I say
- Given fields or records that the person may not read, when the file is made, then they are not in it, and the answer says that only what this person may read was taken. A link to a record that they may not see stands there as "unavailable", without its ID
- Given a collection of which records go along, chosen or only through links, has a field with data about people, or one that does not say so (S-021.7), when I do not say whether such fields go along, then S-032.2 holds, and the answer names them
- Given any choice, when the file is made, then it has no password, sign-in, token, secret, member or role, and no sample record (S-094). The answer says how many samples were left out, and how many links lead out of the file, and to which collections
- Given I want the file locked, when I give a password, by a question or a variable and never as an option, then nobody reads the file or changes it unnoticed without it. If a file with data about people is not locked, the answer says so
- Given a file of that name is there, when I take records out, then it fails, and that file is as before. Given the command was stopped, then no file of that name is there
- Given it ended, when an owner looks at who took data out (S-080.1), then the person, the time, the way, the collections and the numbers are there

### S-107.2: See what would happen

As an app developer, I can try it before anything is saved, so that I am not surprised.

Acceptance criteria:

- Given a file, when I try it, then I read for each collection how many records are new, are there already, would be updated, are in conflict, or would fail and why. Nothing has changed, and the answer says that this can change until I bring it
- Given a collection or field that the app does not have, when I try or bring it, then it fails, names all of these, and nothing is saved. A field that only has another name in the app is found by its lasting ID. I can name what shall be left out
- Given a file that is damaged, was cut off, has a wrong password, or is no such file, when I try or bring it, then it fails with `input.invalid`, and nothing is saved

### S-107.3: Bring them in

As an app developer, I can bring records into an app, so that they are there as they were, and nobody's work is lost.

Acceptance criteria:

- Given an empty app with the same schema files, when I bring 40 articles and their customers, then each has its ID, values and links, whichever stands first, also if two link to each other. Only where both links are required do both fail
- Given a record was brought before and nobody changed it here since, when a newer one comes, then it is updated. If it is the same, nothing has changed
- Given a field is not in the file, because whoever took it out could not read it or a table has no such column, when a record that is here is updated or overwritten, then this field stays as it is, and the answer names it. A new record gets the value that it begins with, and fails if it needs one
- Given the file has a value for a field that the person may not read here, when the record is here already, then it is a conflict, whatever stands there: nobody finds a hidden value by guessing it (S-049.1). Only what the same person brought with the same file, and nobody changed since, counts as the same
- Given a record is a **conflict**, because it was changed here since, was never brought and differs, or its ID is taken by one that is deleted or that the person may not read, when I do not say what to do, then nothing at all is saved, and the answer names the conflicts, with one word for the last two (S-049.1)
- Given I say "leave", when there are conflicts, then these records stay as they are, and all others are brought. Given I say "overwrite", then those that the person may read and change get the values that came, and the old ones are in the history. A deleted or hidden one, and one of an append-only collection, fails all the same
- Given a record is here and did not come, when all are brought, then it is still here. Nothing is ever deleted
- Given a record that an action would refuse, such as one without a title, with a unique value that is taken, one that a hook refuses, or one that the person may not create, when it is brought, then it fails with the error that a person would get. All others are saved, and the command ends with 1
- Given a link leads to a record that is neither here nor among those that come, that the person may not see, or that is "unavailable" in the file, when it is brought, then the record fails, the same for all three. With the option to do without such links, a new record is saved without the link, one that is here keeps the link that it has, and the answer counts these. A required link fails all the same
- Given the person has the right to bring records as they were, when new ones come, then they keep their state, their times and who made them as text. Without it they begin in their first state with new times, and the answer counts those that had another state
- Given a running number, when a new record comes, then it gets the next one here. With the option to keep numbers, which needs the right to bring records as they were, it keeps its own, and fails if that is taken. The next record that somebody makes here gets a number after the highest one, so that it is free
- Given a hook sends a mail or calls another program, when somebody with the right to bring records as they were brings some, then nothing goes out, also not later, and the answer says how many did not. With an option they go out
- Given the person does not have that right, when they bring records, then all goes out as if they had made or changed each by hand. They have to say so by an option, or S-032.2 holds and nothing is saved
- Given an option needs that right and the person does not have it, when they use it, then it fails with `access.denied`, and nothing is saved
- Given more than 100 records and more than 5 % of those tried so far have failed, when the next portion would begin, then it stops and says so. I can go on from there
- Given it was stopped or runs twice at once, when I run it again, then the result equals one run without a stop
- Given it ended, when I read the history of an article, then it says that it was brought, from where, and for whom

### S-107.4: From app to app

As an app developer, I can take records from one running app straight into another, so that no file lies around.

Acceptance criteria:

- Given the address of an app and a token of the person there (S-061), when I take from it or bring to it, then S-107.1 to S-107.3 hold, with the rights of the token. This works with an app in production too, and nobody needs its database
- Given the token is typed as an option, when the command starts, then it ends with 2. It comes from a question, a file or a variable, and stands in no answer, log or file
- Given an address without encryption, when it is not this computer, then the command ends with 2, and nothing was sent
- Given the address leads on to another one, when the command hears that, then it ends with 1 and names the other one. Neither the token nor a record was sent there
- Given I bring to an app in production, when I start, then I have to type its address or give it by an option, as S-032.4 says of a target
- Given the app says that it is asked too much (S-056), or the network breaks, when it goes on, then the command waits as told and goes on. After 5 minutes without an answer it stops, and I can run it again

### S-107.5: From a table or another system

As an app developer, I can bring a table that no app of ours made, so that people need not type it in again.

Acceptance criteria:

- Given a CSV or JSON file and a collection, when I bring it, then each column goes to the field of its name, or to the one that I say. A column without a field fails before anything is saved, unless I say that it is left out
- Given I say which unique field or outside ID (S-068) tells whether a record is here already, when a row fits one record, then the rules of S-107.3 hold for it. If it fits two, the row fails. If it fits one that the person may not see, it fails as a unique value that is taken
- Given I say no such field, when I bring the file, then every row is new. If that was stopped or runs twice at once, the same file goes on with the rows that are not here yet, and none is made twice. Once it has ended, the same person can bring the same file again only with an option that says so. A file that was changed is another one
- Given the field that tells whether a record is here, or by which a link is found, is one that the person may not read on every record that they see, when the file is tried or brought, then it fails and names the field, and nothing is saved
- Given I say whether rows may be only new, only updated, or both, when a row is of the other kind, then it is left out and counted
- Given a cell that is no value of its field, such as `31.02.2027`, when it comes, then the row fails and the answer names the line and the column, and not the value
- Given a link, when a cell holds the ID or the unique value of the other record, then it links to it, if the person may see it
- Given I take a collection out as CSV, when a cell begins like a formula of a spreadsheet, then it is changed so that none runs, and the answer says so. An option leaves it as it is

### S-107.6: Load test data

As an app developer, I can fill an app with many records, so that I see how it behaves when it is full.

Acceptance criteria:

- Given I name a collection and a number, when I ask for made-up records, then there are that many more, each valid by the schema files, with links to records that are there or made too, and each mail address ends as S-094.3 says
- Given the same starting number and an app in the same state, when a colleague asks for them, then they get the same values
- Given a production target or an app in production, when somebody asks for made-up records, then it fails with `cli.production_target`, whatever the options
- Given made-up records, when I take records out, then they stay behind like sample records, unless I say that they go along. I can remove them with one command, which asks as S-032.4 says. One to which a record links that is not made up stays, and is counted

### S-107.7: Take it back

As an app developer, I can undo what I brought, so that a wrong file costs an hour and not a week.

Acceptance criteria:

- Given I name a run, when I undo it, then the records that it made and nobody changed since go to the trash, by the rights of the person. The answer counts those that stay
- Given somebody made something since that hangs on such a record, such as a ticket of a customer, when I undo it, then that customer stays, and so does the ticket. The answer has one word for "changed" and "used", so that it tells nothing about a record that the person may not see
- Given a record was only updated by that run, when I undo it, then it stays as it is, and the answer names it

## Limits

- **The app in this folder** in production needs a sign-in at the terminal, as S-032.4 says of an action. The way of S-107.4 needs none.
- **A conflict that comes up only while it runs,** because somebody changes the record at that moment, is one record that fails. With "leave" it stays.
- **Rights are looked at for each portion.** What the person or token loses while it runs, no later portion takes or brings (S-042).
- **The right to bring records as they were** is given by a role like any other. It also decides who can keep numbers, and who can bring records without anything going out. No role has it by itself, but for that of the owners.
- **Links to members** lead out of the file: the people of the other app are others. I can say which member here stands for one there.
- **Not one moment:** while people work, one collection can be some seconds newer than another. Each record is whole.
- **Without a password the file is open** to whoever gets it. Only the account that made it can read it on this computer.
- **What comes from outside is not trusted.** A place that a file names is never opened. Its text is shown as S-011 says, and an answer has IDs, lines and names of fields, and no values.
- **In one workspace,** which has to be named if the app allows more.
- **At most 1,000,000 records in one run,** with those that come through links. With more it fails before a file is there or anything is saved, and says how many there are. This is a first value, as are the 5 minutes. An answer names the first 100 records of each kind of trouble, and counts all.
- **The form of the file** stands in the guides, so that other programs can write it. A new version of the framework reads the files of the major version before it.

## Both databases

The same file fits both, and the results are the same.

## Not included

- The history of a record, and what is in the trash.
- Schema files, roles, members and settings: the first two are part of the app, and the others belong to its people.
- Doing the same with buttons in an app, and at fixed times (S-084).
- Reading the schema of another system.
- A few invented records and people for everybody who has the app: S-094. A copy of the whole database: S-086 and S-074.

## Open questions

None.

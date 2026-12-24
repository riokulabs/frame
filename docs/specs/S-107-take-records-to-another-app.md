# S-107: Take records to another app

Status: accepted

Decisions used: BEH-01, AUT-02, DAT-03, DAT-05, DAT-08, CON-03 (Agreed); DAT-37, DEV-03, TRU-06 (Recommended)

## Purpose

Eva wrote 40 help articles in the app on the test server. Now they shall be in the one that customers use. Tom wants 5,000 tickets on his computer, to see whether his list is still quick. Today both need a script that makes each record again: with new IDs, so that every link has to be mended by hand.

Two commands of the **command line** (S-032) do it. One **takes** records out into a **file**, the other **brings** them into another app with the same schema files. **The person** is the member for whom a command runs. The examples are `article`, and `customer`, to which articles link.

## Stories

### S-107.1: Take records out

As an app developer, I can take the records of chosen collections into a file, so that I can carry them to another app.

Acceptance criteria:

- Given I name `article` and a person, when it ends, then the file has every article that the person may read, with ID and links, and the answer says how many of each collection
- Given fields or records that the person may not read, when the file is made, then they are not in it, and the answer says that only what this person may read was taken
- Given a chosen collection has a field with data about people, or one that does not say so (S-021.7), when I do not say whether such fields go along, then S-032.2 holds, and the answer names them. If they stay out, the file does not have them
- Given any choice, when the file is made, then it has no password, sign-in, token, secret, member or role, and no sample record (S-094). The answer says how many samples were left out
- Given articles link to customers that are not in the file, when it ends, then the answer says how many links lead out of it, and to which collections
- Given a file of that name is there, when I take records out, then it fails, and that file is as before. Given the command was stopped, then no file of that name is there
- Given it ended, when an owner looks at who took data out (S-080.1), then the person, the time, "command line", the collections and the numbers are there

### S-107.2: See what would happen

As an app developer, I can try a file before anything is saved, so that I am not surprised.

Acceptance criteria:

- Given a file, when I try it, then I read for each collection how many records would be new, are there already, differ, or would fail and why, and nothing has changed. The answer says that this can change until I bring it in
- Given a collection or field in the file that the app does not have, when I try it or bring it in, then it fails, names all of these, and nothing is saved. A field that only has another name in the app is found by its lasting ID
- Given a file that is damaged, was cut off, or is no such file, when I try it or bring it in, then it fails with `input.invalid`, and nothing is saved

### S-107.3: Bring them in

As an app developer, I can bring a file into my app, so that the records are there as they were, and nothing that I have is lost.

Acceptance criteria:

- Given an empty app with the same schema files, when I bring in 40 articles and their customers, then each has its ID, its values and its links, whichever stands first in the file, also if two records link to each other. Only where both links are required do both fail
- Given I bring the same file in again, when it ends, then nothing has changed, and the answer says that all are there already
- Given a record with the same ID is there and differs in something that the file would set, when I bring the file in, then it stays as it is, and the answer names it. Nothing is ever overwritten or deleted
- Given an ID belongs to a deleted record or one that the person may not read, when it is brought in, then it fails with `data.conflict`, the same for both (S-049.1), and a deleted one does not come back
- Given a record that an action would refuse, such as one without a title, with a unique value that is taken, or one that the person may not create, when it is brought in, then it fails with the error that a person would get. All others are saved, and the command ends with 1
- Given an article links to a record that is neither in the file nor in the app, or that the person may not see, when it is brought in, then it fails, the same for both. With the option to leave such links empty it is saved without the link, and the answer counts these. A required link fails all the same
- Given the command was stopped, or runs twice at once, when I run it again, then the result equals one run without a stop
- Given a hook sends a mail or calls another program when an article is made, when it is brought in, then nothing goes out, also not later, and the answer says how many did not
- Given an article was brought in, when I read its history, then it says "from a file", "command line" and the person

### S-107.4: Load test data

As an app developer, I can write such a file with a program, so that I can test with many records.

Acceptance criteria:

- Given the description of the file in the guides, when my program writes one with fields by name and an ID for each record, then it is brought in like one that was taken out
- Given a record without an ID, or with one that S-049.1 refuses, when I bring the file in, then it fails with `input.invalid`, names the line, and nothing is saved

## Limits

- **Which app:** both commands show the target. On a production target, or one that does not say what it is, S-032.4 holds as for an action: the person has to be signed in, or it fails with `cli.sign_in_required`. Until there is a way to do that at the terminal, both work only with targets for development and test.
- **The app sets by itself** what no person can set: running numbers, times and managed fields. A record begins in its first state. If the file has another one, the answer says so and counts them. None of these makes a record "differ".
- **Links to members** count as links that the app does not have: the people of the other app are others.
- **Rights are looked at for each portion.** What the person loses while it runs, no later portion takes or brings (S-042).
- **Not one moment:** while people work, one collection can be some seconds newer than another. Each record is whole.
- **The file is not locked.** Only the account that made it can read it. Whoever gets it reads all of it.
- **A file from outside is not trusted.** A place that it names is never opened. Its text is shown as S-011 says, and an answer has IDs and names of fields, and no values.
- **In one workspace,** which has to be named if the app allows more.
- **At most 100,000 records in a file,** a first value. A larger file fails before anything is saved. An answer names the first 100 records that failed or differ, and counts all.

## Both databases

The same file fits both, and the results are the same.

## Not included

- Overwriting, and taking only some records of a collection.
- Files (S-058), history, drafts, and what is in the trash. Of an article with a draft, the public version is taken (S-026).
- From one running app straight into another, and doing it over the network.
- Spreadsheets, files of other systems, and apps with another schema.
- A few invented records and people for everybody who has the app: S-094. A copy of the whole database: S-086 and S-074.

## Open questions

None.

# S-024: Keep workspaces apart

Status: accepted

**Rests on no open test.** A second barrier inside PostgreSQL (TEN-12) may be added after its test. Nothing here counts on it.

## Purpose

One app serves many customers. None of them may ever see or change the data of another, whether the way there is a list, a search,
a job at night or a plugin.

A **workspace** is one customer or group with its own data. The example is the ticketing app of RFC 2 with the workspaces Acme and Birch.
S-028 says where their data is stored and what the people who run the platform can see.

Follows TEN-01, TEN-02, TEN-05, TEN-09, DAT-08, CON-16 and RFC 2.

## Stories

### S-024.1: Never reach the data of another workspace

As an app developer, I can trust that no code reaches from one workspace into another, so that one forgotten condition is not a leak.

Acceptance criteria:

- Given Acme and Birch both have a ticket with the same ID, when code that works for Acme reads, changes or deletes that ID, then it
  gets the ticket of Acme, and that of Birch is as before
- Given a ticket that only Birch has, when code that works for Acme asks for it, then the answer equals the one for an ID that
  nobody has (S-025)
- Given that ticket, when code for Acme saves a message that points to it, then it is refused in the same way, and nothing is saved
- Given a write goes to the database without the checks of the framework, when a message of Acme points to a ticket of Birch, then
  the database itself refuses it
- Given a list, count, search or total without a condition, when code for Acme runs it, then it covers Acme alone
- Given a request, job or event of Acme, when code runs for it, then it works for Acme, and has no way to choose another workspace.
  Given an action of `csat` takes the ID of a workspace as input, when a member of Acme sends the ID of Birch, then the action
  still reaches the data of Acme alone
- Given code runs for no request, job or event, such as while the app starts, when it reads or writes records of a workspace, then
  it fails with `workspace.missing`, and no records are read
- Given code for Acme starts a job or causes an event, when these run, then they work for Acme, whatever ran before them in the
  same process
- Given a unique value that Birch uses, when Acme saves the same value, then it succeeds
- Given code of a plugin, when it does any of this, then the results are the same

### S-024.2: Prove it for the whole app

As an app developer, I can run one test over everything my app offers, so that I find a leak before a customer does.

Acceptance criteria:

- Given an app with plugins, when I run the leak test, then it tries every collection, relation and action of the model, from Acme
  against Birch and the other way round, and reports how many it tried. It also tries the history, the events, the files and the
  texts of errors
- Given I add a collection or enable a plugin, when I run it again, then the new parts are tried, without a change to the test
- Given an action that returns the title of a ticket of Birch to Acme, when the test runs, then it fails, and names the action and
  its owner
- Given a report of a plugin that counts the tickets of all workspaces, when the test runs, then it fails and names the report: every
  answer for Acme must be the same, whatever Birch has stored
- Given an action with which Acme closes a ticket of Birch, or changes a global record, and which returns nothing, when the test
  runs, then it fails and names the action: after each try, the data of Birch and the global records must be as before
- Given the test cannot try an action, for example for want of a valid input, when it ends, then it fails and names that action:
  nothing is left out in silence
- Given an app without a leak, when the test runs with shared, with isolated and with mixed workspaces, then it passes each time

### S-024.3: Know which workspace a request means

As an app developer, I can trust that a request means one workspace, so that a token of one customer never works on another, and
nobody learns who my customers are.

Acceptance criteria:

- Given an address that names a workspace which does not exist, or one that they are no member of, when somebody asks there with a valid sign-in or token, then it fails with `workspace.not_found`,
  the same for both. Without one, or with an invented token, it fails with `auth.required`, whatever the address: so nobody finds out who my customers are.
  One exception: what an app with a single workspace opens to everybody can be read by all of them (S-091.1)
- Given the app has one common address that names no workspace, when a token of Acme or an allowed header with Acme arrives there,
  then the request works for Acme. With neither, it fails with one of these two, in the same way
- Given that address and an allowed header, when someone who is no member of Acme names Acme in it, and then a workspace that does
  not exist, then both fail with
  `workspace.not_found`, whatever they ask for
- Given a token of Acme, when it is used at the address of Birch, then no record is read, and it fails with `workspace.not_found`. Only the
  log of the app says `workspace.mismatch`
- Given an allowed header names Birch at the address of Acme, or together with a token of Acme, when the request arrives, then the
  same happens. No way of naming a workspace wins over another
- Given a request names its workspace in a header, when the app did not allow that, then the header counts for nothing

## Limits

- **What a workspace shows to everybody,** such as a public picture (S-058), is answered without a sign-in. So whoever finds such an address knows that the workspace exists.

- **An ID** of a record is unique only within its workspace, and always of version 7 (DAT-08), so that both databases sort IDs alike. One from
  outside that is not, in an action, a read, a filter or an import, fails with `input.invalid`. That tells nothing: no record has such an ID.
  An import keeps a foreign ID in a field.
- **Workspaces are flat:** none contains another.
- **Global collections** belong to no workspace. They can be read from every workspace, by whoever a role there allows it (S-025). Only the system
  workspace of S-028 writes them. An action of such a collection that runs for any other workspace fails with `access.denied`, before
  anything is read, whatever the role, and also for a plugin or a job.
- **What this does not stop:** a plugin with permission for its own SQL, and anyone with the account of the database.

## Both databases

The same criteria hold on PostgreSQL, MariaDB and a Galera cluster. MariaDB has nothing like the barrier of TEN-12, so no result
here may depend on it.

## Not included

- Where data is stored, and the people who run the platform (S-028).
- Who may see what inside one workspace.
- Sharing content and reports across workspaces (TEN-11).
- Sign-in and custom domains.

## Open questions

None.

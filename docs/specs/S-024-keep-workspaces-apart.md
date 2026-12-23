# S-024: Keep workspaces apart

Status: accepted

**Rests on no open test.** A second barrier inside PostgreSQL (TEN-12) may be added after its test. Nothing here counts on it.

## Purpose

One app serves many customers. None of them may ever see or change the data of another, whether the way there is a list, a search,
a job at night or a plugin.

A **workspace** is one customer with its own data. The example is the ticketing app of RFC 2 with the workspaces Acme and Birch.
S-028 says where their data is stored and what the people who run the platform can see.

Follows TEN-01, TEN-02, TEN-05, TEN-09, CON-16 and RFC 2.

## Stories

### S-024.1: Never reach the data of another workspace

As an app developer, I can trust that no code reaches from one workspace into another, so that one forgotten condition is not a leak.

Acceptance criteria:

- Given Acme and Birch both have a ticket with the same ID, when code that works for Acme reads, changes or deletes that ID, then it
  gets the ticket of Acme, and that of Birch is as before
- Given a ticket that only Birch has, when code that works for Acme asks for it, then the answer equals the one for an ID that
  nobody has
- Given that ticket, when code for Acme saves a message that points to it, then it is refused in the same way, and nothing is saved
- Given a write goes to the database without the checks of the framework, when a message of Acme points to a ticket of Birch, then
  the database itself refuses it
- Given a list, count, search or total without a condition, when code for Acme runs it, then it covers Acme alone
- Given code does not say for which workspace it works, when it reads or writes, then it fails with `workspace.missing`, and no
  records are read
- Given code for Acme starts a job or causes an event, when these run, then they work for Acme, whatever ran before them in the
  same process
- Given a unique value that Birch uses, when Acme saves the same value, then it succeeds
- Given code of a plugin, when it does any of this, then the results are the same

### S-024.2: Prove it for the whole app

As an app developer, I can run one test over everything my app offers, so that I find a leak before a customer does.

Acceptance criteria:

- Given an app with plugins, when I run the leak test, then it tries every collection, relation and action of the model, from Acme
  against Birch and the other way round, and reports how many it tried
- Given I add a collection or enable a plugin, when I run it again, then the new parts are tried, without a change to the test
- Given an action that returns the title of a ticket of Birch to Acme, when the test runs, then it fails, and names the action and
  its owner
- Given the test cannot try an action, for example for want of a valid input, when it ends, then it fails and names that action:
  nothing is left out in silence
- Given an app without a leak, when the test runs with shared, with isolated and with mixed workspaces, then it passes each time

### S-024.3: Know which workspace a request means

As an app developer, I get an error when a request names two workspaces, so that a token of one customer never works on another.

Acceptance criteria:

- Given a token of Acme, when it is used at the address of Birch, then it fails with `workspace.mismatch`, before any record is read
- Given an address that belongs to no workspace, when someone opens it, then the answer equals the one for a workspace that they
  may not see
- Given a request names its workspace in a header, when the app did not allow that, then the header counts for nothing

## Limits

- **An ID** is unique only within its workspace.
- **Workspaces are flat:** none contains another.
- **Global collections** belong to no workspace. Every workspace can read them, and only the system workspace of S-028 writes them.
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

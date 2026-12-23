# S-028: Place workspaces and run the platform

Status: accepted

**Waits for a test:** one pool of connections for many isolated databases on MariaDB (TEN-13). Nobody builds isolated workspaces on
MariaDB before.

## Purpose

Most customers share a database. One demands its own, and nobody wants a second version of the app for it. The people who keep the
platform running need to know which customers there are, and not what they store.

A workspace (S-024) is **shared**, in one database with others, or **isolated**, in a database of its own. The **control plane** knows
every workspace and holds no customer records. The people who run the platform are members of a reserved **system workspace**.

The example is the ticketing app of RFC 2 with the workspaces Acme and Birch, which are shared, and Hospital, which is isolated.

Follows TEN-02, TEN-03, TEN-15, IDN-02, CON-16 and RFC 2.

## Stories

### S-028.1: Give one customer its own database

As an app developer, I can keep the data of one customer in a separate database, so that I can win a customer who demands it.

Acceptance criteria:

- Given Hospital is created as isolated, when its members work, then its records, history, jobs, waiting events, search and saved
  results of repeated requests are in its own database, and none are in the shared one
- Given a member of Hospital attaches an X-ray, when it is stored, then it lies in a file storage that belongs to Hospital alone, with
  an account of its own. Without such a storage, creating Hospital fails with `workspace.storage_missing`
- Given the same app and plugins, when they run for Acme and for Hospital, then every action gives the same result, with no change
  to code or configuration of a plugin
- Given the database of Hospital cannot be reached, when a member of Acme works, then it succeeds. A member of Hospital gets
  `workspace.unavailable`
- Given creating a workspace stops half way, when someone asks for it, then it is not open to anyone. When creating is started
  again, then it goes on, and there is one workspace

### S-028.2: Run the platform without reading along

As a member of a customer's workspace, I can trust that the people who run the platform do not read my records, so that I can store
confidential things.

Acceptance criteria:

- Given a member of the system workspace who is not a member of Acme, when they list the workspaces, then they see that Acme exists,
  its state, and the names of its database and server. They see no record of it, and no account, password or full connection
  address
- Given the same person, when they ask for a ticket of Acme, then the answer equals the one for a workspace that does not exist
- Given two members of the system workspace, neither with a right inside Acme, when one invites themselves or the other to Acme (S-059), then it
  fails with `access.denied`: only a member of Acme with the right to do so can invite someone
- Given someone creates a workspace without naming its first owner, when it is sent, then it fails with `workspace.owner_missing`. The
  creator does not become a member. If the named owner is a member of the system workspace, it fails with
  `workspace.invalid_owner`
- Given a member of Acme with the right to do so invited that person, and they accepted, when an owner of Acme looks at its members, then they see that person
- Given a member of Acme without a membership in the system workspace, when they create or list workspaces, then it fails with
  `access.denied`
- Given a person is a member of Acme and Birch, when they work in Acme, then they see nothing of Birch

### S-028.3: Start with one customer

As an app developer with one single company, I get one workspace by itself, so that I need not learn about workspaces first.

Acceptance criteria:

- Given a new app without any setting for workspaces, when it starts, then there is one workspace, and no request has to name it
- Given that app, when code runs for no request, job or event and reads records, then it fails with `workspace.missing`, as it would
  with many: the mistake shows before the second customer comes
- Given that app has data, when I allow more workspaces and create a second, then the records of the first are as before, with the
  same IDs
- Given more workspaces are allowed, also before the second exists, when a request names none, then the answer equals the one for a
  workspace that does not exist. There is no default any more
- Given more workspaces are allowed, when an owner of the first one lists or creates workspaces, then it fails with `access.denied`.
  Only a person whom I name while allowing it, with access to the server, becomes a member of the system workspace

## Limits

- **Isolated** separates the data, not the running app. Common to all stay the processes, plugins, logs, global collections, the list
  of workspaces, and with shared sign-in also names, addresses and passwords of users.
- **While the database of an isolated workspace is down,** anyone at its address may learn that it exists.
- **What this does not stop:** a person with the account of a database can read it.
- **Order of errors:** whoever lacks the right to create or list workspaces gets `access.denied`, before anything else is checked.
- **No error to a person** holds an address, an account, a password or a text of the database or storage, also not
  `workspace.unavailable` and `workspace.storage_missing`. The log has the cause, without the password.
- **Agents and tokens** of a member of the system workspace can do no more than that member (AUT-03).
- No target yet for the number of workspaces.

## Both databases

The results are the same on PostgreSQL, MariaDB and a Galera cluster.

## Not included

- Freezing, suspending, deleting, exporting and moving a workspace (TEN-06, TEN-07, TEN-10).
- Support access for a limited time.
- Spreading workspaces over many databases, and choosing the database (TEN-04, TEN-08).
- Limits, prices and fairness (TEN-14), and organizations that group workspaces (TEN-05).
- Working while the control plane is down.
- Sign-in. Its spec has to keep the people who run the platform from taking over a member's account.

## Open questions

None.

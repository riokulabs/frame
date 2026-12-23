# S-057: See how a running app is doing, and start only a safe one

Status: accepted

Decisions used: OPS-01, OPS-05, OPS-06, OPS-07, TRU-12, CON-11, CON-16, AUT-01, SHR-05, EVO-13

## Purpose

Ana calls: "It says error." Since this morning no confirmation has gone out. And the key that protects all secrets is the one from the
guide. The **operator**, who runs the app, has to see each of these, and the last one before anybody can use it.

The **state** says how the app is doing now. The **log** has one entry for each thing that happened. An app runs in
**development**, where somebody tries it out on their own computer, or in **production**, where people rely on it.

## Stories

### S-057.1: Find what happened to one person

As an operator, I can find the cause of one error, so that Ana gets help while she is on the phone.

Acceptance criteria:

- Given any request, when it fails, then the answer has a number, and the log has an entry with that number, the code,
  the release and the time, and the action and the workspace if the app knows them, also when only a part of all requests is recorded in detail
- Given Ana's booking promised a job, when that job fails, then its entry has the number of her request
- Given a text with a line break or an invisible character comes from outside, when it is recorded, then it stays inside its one entry,
  and is shown as S-011 says
- Given the program that collects the records cannot be reached, when people work, then nothing fails or waits because of it. When it is
  back, the log says how much is missing

### S-057.2: See whether all is well

As an operator, I can ask one question, so that I know what is wrong and what to do.

Acceptance criteria:

- Given nothing is wrong, when I ask for the state, then it says so. It names the release, each database with what a saved change
  survives there (S-052.4), the oldest waiting job and the number of failed ones
- Given a database is down, work piles up, or a database is not ready for this release, when I ask, then the state names it, since when or that
  it was so before the app started, and what to do. The rest is still shown
- Given a part cannot be found out within 5 seconds, when I ask, then it says `unknown` for that part, and never that it is well
- Given nobody can sign in because a database is down, when I ask with a command on the server, then I get the same state. The command
  needs access to the files and settings of the app. A request over the network gets no more for coming from the same computer: behind a
  proxy, that is true of every stranger
- Given a member without the right to see it, when they ask, then it fails with `access.denied`, and no role in an ordinary workspace
  gives that right. A stranger learns only whether the server is ready

### S-057.3: Hear it before a customer does

As an operator, I can let my own tools watch the app, so that I hear of trouble first.

Acceptance criteria:

- Given a tool that reads the usual open format (OPS-05), when it is connected, then it gets the number and duration of requests,
  actions and jobs, how many failed, and how long work waits
- Given the oldest job that is due waits for over 60 seconds, or more than 1 of 100 requests fails by a fault of the app
  and not of whoever sent it, when that lasts for 5 minutes, then
  the rule that comes with the framework reports it, with a page that says what to do
- Given 10,000 workspaces, when the tool collects numbers, then these do not grow with the number of workspaces: none has a name,
  address or ID of a workspace, a person or a record

### S-057.4: Record nothing that belongs to customers

As a member, I can rely on it that what I write is not in the log, so that nobody reads it there.

Acceptance criteria:

- Given Ana saves a record, asks a question, signs in or causes an error, when I search the log, the state and the numbers for what she
  typed, then nothing is there. Workspace and person stand in the log only as IDs
- Given a plugin records a value that it did not state beforehand, when the app runs in production, then the value is left out, and the
  entry says so. In development, it is an error
- Given an error in the running app, whoever made it, when it is recorded, then the entry has nothing of what the error says. In development, the
  window in which the app was started shows its message beside the entry (S-014, "Limits")
- Given a secret of the app or of a workspace, when anything is recorded, then it is never there, and no setting changes that

### S-057.5: Refuse to start when anyone could get in

As an operator, I cannot start an open app by mistake, so that no stranger finds it first.

Acceptance criteria:

- Given nothing says how the app is to run, or it says something unknown, when it starts, then it runs in production
- Given it runs in production, when the key for the secrets is missing, shorter than required, or one that stands in our guides or examples,
  then it does not start, with `security.unsafe_start`
- Given the same, when the address for people does not begin with `https`, then it does not start, with the same code
- Given several such faults, when it starts, then one run names all of them, each with what to do. No value is shown, no plugin has run,
  and nothing has answered
- Given it runs in development, when it starts, then it needs none of this and says so. It makes a key of its own, never one from a
  guide, and shows a link in the window where it was started. If it is told to answer other computers, it does not start
- Given the same, when a request has neither that link nor a sign-in or token of this app, then it learns only whether the server is
  ready, wherever it comes from. So a proxy that was put in front by mistake, or a web page in my browser, opens nothing
- Given a new app that nobody owns yet, when a stranger opens it first, then they find no way to become its owner, and no account with a
  password that came with the framework. The first person comes in only through a link that a command on the server makes. It works once

### S-057.6: Take a risk only knowingly

As an operator, I can allow a risk by its name, so that it is a decision and not an oversight.

Acceptance criteria:

- Given a web page of another address wants to use the app, a collection is open to everybody, the app may call addresses inside my
  network or without `https`, its description can be read without signing in, or it sends anything about itself to the makers of the
  framework, when nobody allowed this by name, then it is off. One exception: a collection that the app opens to everybody needs no such
  yes in development (S-091.4)
- Given an address outside my network passes a call on to one inside, when the app follows it, then that is refused in the same way
- Given I allowed one of these, when I ask for the state, then it is there, as long as it is allowed. The log says it at each start
- Given the app runs in production, and the connection to a database on another computer is not encrypted, or the account of the running app may change tables, when it
  starts, then it starts, and log and state have a warning
- Given I try to allow a fault of S-057.5, a secret in the log, or the text of an error in an answer, when the app starts, then it does
  not, with `settings.unknown`: there is no such setting

## Limits

- The 60 seconds, 5 minutes and 1 of 100 are starting values of the design plan. An operator can change them in their own tools.
- **While an app starts,** the message of an error is shown. A plugin that reads records then can have a value of one in it, and a secret in
  another form than its own is not found (S-014).
- **The log is no proof.** It can lose entries. Who changed what stands in the history (S-049).
- This does not protect against a plugin that means harm, or against somebody who controls the server.
- **One setting outside the app** says whether it is development or production. A third word, `test`, is for a test server that others reach: the app runs as in
  production, and only the commands treat its database otherwise (S-032). It is the same one by which the command line knows its target
  (S-032): whoever starts the app and whoever runs a command on its database read the same word. If the address of the
  database comes from another place than this word, both take it as production.
- The app sees only what it is told: if something in front of it takes away the encryption, it believes the address that it was given.
- The check of S-057.5 comes with the check of the settings (S-014, "Limits"), and the command line can do it without a start (S-032.1).

## Both databases

The same state and the same warnings.

## Not included

- Who causes too much load, and limits.
- Sending a mail or message, and screens. The first release has no admin.
- A record of sign-ins and refusals that counts as proof (TRU-06), an archive for support, and more detail for one workspace for a time.
- Files: from where they are served, and whether they are checked. That comes with files.
- Replacing the key, and what happens when it is lost.
- A warning on a database account that can pass by the second barrier between workspaces. It comes with that barrier (TEN-12).

## Open questions

None.

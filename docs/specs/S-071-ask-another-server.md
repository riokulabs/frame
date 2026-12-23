# S-071: Ask another server

Status: accepted

Decisions used: FND-05, FND-06, CON-16 (Agreed); CON-11, TRU-01, TRU-12 (Recommended)

**One part comes with jobs (S-035):** calls from work that is done later. Calls from a before hook need nothing of it.

## Purpose

A ticket is closed, and the shop of Acme has to give the money back. Or Ana types in the number of an order, and the app asks the shop whether there is one. Without help from
the framework, each app writes this by itself, and forgets the same things: an end to the waiting, a way into the network, a password in the log.

An **other server** has a name in the app, an address, and perhaps a secret. A **call** is one request of the app's code to it, with one answer.

In the examples, `shop` is that server, at `https://shop.example.com/api`. A before hook of `ticket.create` asks it for an order, and a job, `ticket.refund`, tells it to give
money back. S-051 says what a before hook is.

## Stories

### S-071.1: Call it by its name

As an app developer, I can call a server that my app named, so that an address or a secret never stands in the middle of my code.

Acceptance criteria:

- Given `shop` with an address and a secret in the settings, when the job calls `/orders/17` there, then the shop gets the request with the secret where I said that it belongs, and
  my code gets the number of the answer, its headers and its content
- Given the shop answers "not found" or with an error of its own, when that happens, then my code gets this answer, and decides
- Given my code calls a server that the app did not name, when it runs, then it fails with `call.unknown_server`, and nothing is sent
- Given `shop` has no address, or its secret is missing, when it is called, then it fails with `settings.not_set_up`, and nothing is sent. The app starts without it, unless I say
  that it needs it
- Given a part of the address comes from a person, such as the number `../admin`, when I put it in as a value, then it stays that one part, and reaches no other address.
  A value that is only `.` or `..` cannot stay one, so the call fails with `address.not_allowed`, and nothing is sent
- Given each workspace may set its own shop, when the job runs for Acme, then it calls the address of Acme with the secret of Acme, by the rules of S-048
- Given I check the app, when I look at the list, then it names each other server, and which hooks and jobs call it. A name that they call and nobody described fails with
  `call.unknown_server`

### S-071.2: Call only where nothing waits

As an app developer, I hear when a call stands in the wrong place, so that a slow shop never locks our tickets.

Acceptance criteria:

- Given the code of an action, an inside hook or a change hook calls the shop, when it runs, then it fails with `call.not_here`, nothing is sent, and nothing is saved. The
  message says to use a before hook to ask, and a job to tell
- Given `ticket.merge` has changed two tickets and calls `ticket.create`, when the before hook of `ticket.create` then asks the shop, then nothing is sent, and the hook gets `call.not_here`: the
  tickets are locked until the merge ends. That holds for the before hooks of every action that another one calls. If the hook does not handle it, the whole merge fails with `action.hook_failed`, and nothing is
  saved. If the hook is optional, the merge goes on without it. Only the before hooks of the action that was started first may ask
- Given a before hook asks the shop, and no answer comes within its 2 seconds, when Ana creates a ticket, then it fails with `action.hook_failed`, and nothing is saved. If the hook is
  optional, the ticket is saved without it (S-051)
- Given Ana asks for a dry run, when the before hook calls the shop, then nothing is sent, and my code gets `call.dry_run`. If it does not handle that, the dry run fails with
  `action.hook_failed`

### S-071.3: Not wait forever, and not twice by accident

As an app developer, I can rely on an end to each call, so that a broken shop does not break the app.

Acceptance criteria:

- Given the shop cannot be reached, takes longer than 10 seconds, breaks off, or sends more than 5 MB, counted unpacked, when a job calls it, then it fails with `call.failed`, which names the server and
  which of these it was. I can set another time for a server, up to 60 seconds
- Given a call failed, when nothing else is said, then the framework does not repeat it: the shop may have done it. If the job is tried again (S-035), my code can send the same value as
  before, by which the shop can tell

### S-071.4: Give nothing away

As an operator, I can rely on it that a call goes only where it should, so that nobody reaches my network through the app.

Acceptance criteria:

- Given the address of a server is inside a network, or its name leads to one, now or only at the time of the call, when it is called, then it fails with `address.not_allowed`,
  and nothing is sent. Only I can allow one, by name and port (S-057.6). That holds for an address that I set, and never for one that a workspace sets
- Given an address without `https`, when it is called, then it fails with `address.not_allowed`, unless I allowed that by name (S-057.6). Given a server that cannot prove that it is the one that was named, then it
  fails with `call.failed`. In both cases nothing is sent, also no secret
- Given the shop points to another address, when my app gets that answer, then the call does not follow it, and the code gets the answer as it is
- Given any call, when it ends, then the log has the name of the server, the number of the answer or the reason, and how long it took. Neither the log nor an error that a person
  sees has the path, a header, or anything that was sent or answered
- Given a copy of the database runs elsewhere, when nobody has said yet what it is, or it is a copy, then no call goes out, by the rules of S-086

### S-071.5: Test without the shop

As an app developer, I can test my app without the other server, so that no test sends anything or fails because of it.

Acceptance criteria:

- Given a test that says what `shop` answers to `/orders/17`, when the hook asks, then it gets that answer, and the test can read what would have been sent, without the secret
- Given a test that says nothing, when the hook asks, then it fails with `call.no_answer_given`, which names the server, and nothing leaves the computer

## Limits

- **10 seconds, 60 seconds and 5 MB** are proposals. The 2 seconds are those of S-051.
- **Who may decide:** the app developer names the servers. Who sets address and secret is in S-046 and S-048. No request from outside can name a server or an address.
- **If several errors apply,** the order is `call.unknown_server`, `call.not_here`, `call.dry_run`, `call.no_answer_given`, `app.moved_or_copied` (S-086), `settings.not_set_up`, `address.not_allowed`, `call.failed`.
- **A plugin** calls by the same rules, and names its servers as an app does. Its list stands with that of the app.
- **What this does not stop:** code of an app or a plugin that calls by another way (FND-05). So the network should block the way inside too.

## Both databases

No difference.

## Not included

- An address that somebody types into a record, such as that of a picture.
- Telling others that something happened (S-060), and taking what they send.
- Signing in at the other server with an account of a person, and secrets that have to be renewed there by themselves (CON-13).
- An answer that comes in pieces, an open line in both directions, and other ways than HTTP.
- Keeping an answer for later, a limit on calls at the same moment, and stopping for a while after many failed.

## Open questions

None.

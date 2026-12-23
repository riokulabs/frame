# S-052: When a database server fails

Status: accepted

Decisions used: DAT-07, DAT-09, DAT-15, CON-07, CON-16, OPS-04, OPS-07, OPS-08, SHR-05, TEN-03

## Purpose

Ana books a tent for a wedding, and at that second a database server dies. She must not believe something wrong: that it is booked, that
it is not, or that nothing is.

A database server **fails** when it is killed, cannot be reached, does not answer, or refuses to save. That another server takes over is
the work of the database's own tools. The **operator** runs the app.

Everything here holds for a person, a program, an agent, a job and a plugin alike.

## Stories

### S-052.1: Know whether it was saved

As a member, I can rely on what I was told, so that nobody arrives and finds no tent.

Acceptance criteria:

- Given Ana was told that her booking is saved, when a database server is killed right after, then the booking is there when the server
  is back or another one took over. This holds for each failure that the state of S-052.4 names as survived
- Given a server fails before the app tells it to save, when Ana gets her answer, then it is `workspace.unavailable`, and nothing is
  saved, also not later
- Given the connection breaks while the booking is being saved, when the app can find out in time what happened, then Ana gets the true
  answer, as if nothing had been wrong
- Given it cannot find out for certain, when the time is over, then she gets `system.outcome_unknown`. It says that the booking may be
  saved or not, and that the same request can be sent again if it had a repeat key (S-043.4). Without one, it says to look first
- Given the app does not know whether something was saved, when it goes on, then it never says that it failed, and does it again by
  itself only with a repeat key

### S-052.2: Never see a wrong picture

As a member, I can tell a failure from an empty list, so that I do not give away what is booked.

Acceptance criteria:

- Given a server fails, when Ana opens a list, a record, a count, a total or a search, then it fails with `workspace.unavailable`. It is
  never empty, never zero, and never `data.not_found`
- Given only a part could be read, such as the bookings and not their customers, when the rest fails, then the whole answer fails
- Given her roles or teams cannot be read because of the failure, when she asks for something, then she gets the same error, and neither
  `access.denied` nor an empty list
- Given a server knows that it was cut off from the others, as one of a Galera cluster does, when Ana reads from it, then she gets the
  same error, and not what it knew before. A main server that lost its copy and still saves has
  not failed
- Given Ana saved something and another server took over, when she asks for the newest state (DAT-09), then her change is in it. This
  too holds for each failure that the state of S-052.4 names as survived
- Given a server is dead, or takes requests and never answers, when Ana sends one, then she has an answer within 10 seconds
- Given the database of Hospital never answers and 200 requests wait for it, when a member of Acme works in another database, then it
  succeeds

### S-052.3: Go on without help

As an operator, I need to do nothing when a server is back, so that a failure at night ends at night.

Acceptance criteria:

- Given a server was down for a minute or for a day, when it or another one accepts work again, then requests and jobs succeed within 10
  seconds, without a new start of the app
- Given a server is down, when a tool asks the app whether it should be started again or get no more requests, then the answer is no to
  both: a new start would not help, and all processes would go at once
- Given a server fails while thousands of requests come in, when I read the log, then it has one entry for the start of the failure and
  one for its end, with the database, the reason and the time. It has no password and no value of a record
- Given the server fails again and again, when that goes on for an hour, then each request still has one of the answers above, and the
  app keeps running

### S-052.4: See what a failure would cost

As an operator, I can see before a failure whether saved changes could be lost, so that I can decide it myself.

Acceptance criteria:

- Given a database, when I ask for the state of the app, then it says what a saved change survives there: the loss of one server, or
  only a crash of the server, or not even that
- Given it does not survive one of these because of a setting, when I ask, then the state names the setting
- Given the app cannot find out, for example for want of a right in the database, when I ask, then it says `unknown`, and never
  something better
- Given a setting was changed while the app runs, when I ask again, then I see the new state
- Given a member without the right to see the state of the app, when they ask, then it fails with `access.denied`. No role in an
  ordinary workspace gives that right
- Given a change could be lost already in a crash, or the app cannot find out, when it is started, then it starts, with a warning. That the loss of the
  only server loses changes stands in the state alone

## Limits

- **10 seconds for an answer** and **10 seconds until work goes on** are starting values. The first leaves room for 2 seconds to wait
  for a connection and 5 for the work. The time that another server needs to take over does not count.
- **One test decides both,** Q-SHR-6: a server is killed, cut off from the network and made to hang while requests come in. If it fails,
  the numbers change and not the criteria.
- If the server works and only too many requests wait, the answer is `system.busy`, and nothing is saved.
- The lost disk of a single server is a matter for backups.
- What is lost when another server takes over can be a role that was taken away, or a secret that was stopped. Then it counts again,
  although somebody was told that it is gone.
- While a database is down, anyone may learn that a workspace exists, if its address can still be looked up. S-028 says it for isolated
  ones, and it holds for shared ones too.

## Both databases

The answers are the same. A Galera cluster is meant with one server for all changes (DAT-15).

## Not included

- Starting without a database (S-014), a program that is killed (S-049), and how a repeat is made safe (S-043.4).
- Setting up servers, taking over, keeping an old main server from being used after that, backup and restore.
- Signing in, and how long somebody stays signed in while the database of all workspaces fails.
- Failing file storage, search engines, caches and outside services.
- Telling the operator by mail or phone.

## Open questions

None.

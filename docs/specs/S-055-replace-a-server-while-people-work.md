# S-055: Replace a server while people work

Status: accepted

Decisions used: OPS-04, OPS-13, FND-02, FND-11, BEH-02, BEH-03, BEH-08, CON-07, SHR-05

## Purpose

A new release has to go live on Friday noon, while Ana and forty others take bookings. None of them should notice.

A **server** is one process of the app. It answers requests, does jobs, or both. A server is **replaced** when a new one is started, and
the old one is stopped after the new one is ready. The **distributor** stands in front, and sends each request to one of the servers. It
and the tool that starts servers are not part of the framework. The **operator** runs the app.

Everything here holds for a person, a program, an agent and a plugin alike.

## Stories

### S-055.1: Work on while a server goes

As a member, I can work on while a server is replaced, so that nobody has to wait for the night.

Acceptance criteria:

- Given Ana's booking is being saved, when her server is asked to stop, then it is finished, and she gets her answer
- Given a server was asked to stop less than 5 seconds ago, when a request still reaches it, then it is answered like any other
- Given a server is replaced, when Ana sends her next request, then another one answers it. She is still signed in, and sees what she
  saved before
- Given Ana loads up a file or follows live changes, when that still runs 30 seconds after the server was asked to stop, then it is
  broken off. If no answer has begun, she gets `system.busy` when nothing was saved, and `system.outcome_unknown` when the app cannot
  tell (S-052.1). An answer that has begun breaks off in a way that shows that it is not complete
- Given a server is killed without warning, when Ana's request was sent to it, then only such requests break off. When she sends hers
  again with the same repeat key, another server gives the first answer or does it now, and never twice (S-043.4)

### S-055.2: Get people only when ready

As an operator, I can ask a server whether it wants requests, so that nobody is sent to one that cannot answer.

Acceptance criteria:

- Given a server that is starting, when it is asked, then it says no, until the app is running (S-014). From then on it says yes
- Given a server was asked to stop, when it is asked, then it says no at once, and never yes again
- Given a server cannot take up a request for more than half a second, because code computes without a pause, when it is asked, then it
  says no or nothing. It says yes again when that is over
- Given a database fails, when a running server is asked, then it still says yes (S-052.3)
- Given the new release does not start, when all its servers have ended or wait, then none of them ever said yes, and the old ones serve
  as before
- Given a stranger asks a server, when it answers, then they learn yes or no, and no reason, name or version

### S-055.3: Finish what was begun

As an app developer, I can rely on promised work, so that each customer gets the confirmation, whichever server was to send it.

Acceptance criteria:

- Given a server is asked to stop, when a job waits, then this server does not begin it, and another one does
- Given a job is running there, when it has not ended 30 seconds after the server was asked to stop, then another server can begin it at once, and this does not
  count as a try. From then on the first server saves nothing more for it. If it ends in time, no other server runs it
- Given a server is killed while it runs a job, when 2 minutes have passed, then another one has begun it, if one is free. Nobody has to
  do anything
- Given a job may run twice because of this, when its code is safe to repeat, then its effect is there once
- Given the old and the new release run together, when a server finds a job that only the other release knows, then it leaves it there.
  The job neither fails nor gets lost, also when the operator goes back to the old release. Only when no server that knows it has run for 24 hours, it has failed (S-035.3)

### S-055.4: Keep a fault where it is

As a member, I can work on when somebody else's request hits a fault, so that one mistake does not stop everybody.

Acceptance criteria:

- Given code of an action throws while it answers Tom, when that happens, then Tom gets `action.failed` with a number that finds the
  entry in the log. If the code belongs to no action, such as code that takes part in reading, the code is `system.unexpected`. The
  answer does not have the text of the error. Nothing of the change is saved, and all other requests go on
- Given code that answers Tom, or a job, did not wait for a promise, when that promise is rejected, then all other requests and jobs go
  on, and the log names the fault. If it belongs to an action that is not saved yet, nothing of it is saved, and Tom gets a failure: the
  one of the framework if a question or change of the action failed, such as `data.not_found`, and otherwise `action.failed`
- Given any other error that nobody caught, when it happens, then the server ends within 5 seconds (S-014.4), and says no at once.
  Requests that end in that time get their answer. An error thrown in a timer is one of these, also when a request set the timer
- Given a job throws, when that happens, then only this job counts as failed for this try

### S-055.5: Know when it is over

As an operator, I know how long a server takes to go, so that I can plan a release.

Acceptance criteria:

- Given any server, when it is asked to stop, then it has ended after 40 seconds at the latest, whatever still runs (S-014.4)
- Given a server had to break something off, when it ends, then the log says how many requests and jobs, and of which action. It has no
  value of a record

## Limits

- **Times:** 5 seconds of still answering, then 25 for what runs, 40 in all (OPS-04). An action has at most 5 seconds, so only files,
  live changes and jobs can be broken off. If they use all of their time, 10 seconds are left for the plugins to stop. What does not
  finish in that time is reported (S-014.4).
- **"Nobody notices" needs a distributor** that asks each server at least every 2 seconds, sends it nothing more after the first no, and
  waits longer for an answer than the app does. The framework comes with an example that was tested.
- **The test of this spec** runs on each of the two databases, with three servers that all answer requests and do jobs. The distributor
  asks every 2 seconds, and does not repeat a failed request by itself. Load: 200 requests per second, of which 80% read, 15% change
  something and 5% search. Each change promises one job. One request in 200 is a file that takes 20 seconds, and one job in 200 takes
  40, so that some are always running when a server stops. First all three servers are replaced one after another, in 20 rounds. Then
  one is killed 20 times, at least 2 minutes apart: a job that loses its server three times in a row has failed. Two programs outside
  the app keep lists: one sends the requests, the other is called by the jobs.
- **It passes** if in the first part no request fails, which means no connection, a broken one, an error of the server, or no answer
  after 30 seconds. In the second part only requests that were sent to the killed server fail, and each of them succeeds when it is sent
  again with the same repeat key. In both parts, each confirmed change is there once, a change without a confirmation belongs to a
  request whose answer was lost, and each change had one effect outside. A second call with the same key is allowed. 3 minutes after the
  last replacement, every job is done.
- **It has to be able to fail:** it does so with a server that stops at once, and with a job whose key changes when it is repeated.
- The numbers of the test are starting values. If it fails, they may change, and the criteria do not. 60 stops without a fault show only
  that a fault comes in fewer than about 1 of 20.
- Code that never gives control back holds up its whole server. Other servers go on, and the tool that runs the app has to end that one.
- A server that uses up its memory counts as killed. With one server only, nobody is served between its stop and the next one.

## Both databases

No difference.

## Not included

- What two releases may do to the same data (S-027.2), and changing the tables.
- A database server that fails (S-052), and too many requests at once.
- The order of a release and the tools for it. Servers for jobs go first (OPS-13).
- How jobs are shared out, tried again and shown.
- What a page that is already open does after a release.

## Open questions

None.

# S-066: Compare the speed with Payload

Status: accepted

Decisions used: AUT-02 (Agreed); SHR-07 (Needs a test)

**The test of SHR-07 decides how a slower change is stopped before it is merged.** Nothing here waits for it: each run checks its own method (S-047.4).

**Built in two stages,** named at each story: Data, once an action can be run and records can be found, and APIs and sign-in, once there are REST and tokens.

## Purpose

An app developer builds with Payload today, and wants to know whether our framework is slower. They run one command and see the same small app on both, what each
side did, and how long it took.

The app, its data and the ratio are those of S-047, and so are its five operations. Three more are measured here, because frameworks differ there: the list of open tickets with its exact total, the newest 20
messages of one ticket, and a change of a ticket that the person may not see, which is refused. In all eight, a person asks who sees only the tickets of their own teams, and the messages of those tickets.

**The aim:** beside Payload with the same duties, no operation is slower. Beside Payload as it comes, none takes more than 1.5 times as long.

The app exists three times:

- **The framework:** with nothing chosen.
- **Payload, as it comes:** the same collections, workspaces and access rules, and whatever else it does by itself.
- **Payload, same duties:** also with a history, refusal of an old version, and events saved with the data.

Both Payload apps use only what Payload offers to everybody: its settings, its official plugins, and code at the places it has for that.

## Stories

### S-066.1: Know what is compared (Data)

As an app developer, I see what each side does, so that no number misleads me.

Acceptance criteria:

- Given the same data, when each operation runs once in the framework and in the app with the same duties, then the answers hold the same records and values, and
  afterwards both can say who changed which field when, from what to what. How they store it may differ
- Given a person who may not read tickets, a ticket of another workspace, a missing `subject` or an old version, when an operation runs, then both refuse it, and neither
  has saved anything
- Given the app as it comes, when the same checks run, then the first three are refused there too. What it does not do is listed beside its numbers, by name
- Given one of these fails, when I start the comparison, then it stops with `compare.not_equal`, names the operation, and measures nothing
- Given a duty that Payload cannot do with what it offers, when the result is shown, then this stands beside every ratio that it touches, and the framework is not called
  faster there

### S-066.2: Measure from code (Data)

As an app developer, I get a first answer before there is an API, so that a slow part is found early.

Acceptance criteria:

- Given both apps on PostgreSQL, when I start the comparison, then each operation is called from code in both, for a person whose rights are checked. Calls that skip the
  rights stop it with `compare.not_equal`
- Given it ran, when I read the result, then each operation has the median, the 95th percentile, the number of queries, and the ratio of the framework to each Payload app
  with its interval
- Given the whole interval is above 1, when the result is shown, then the operation is "slower"; below 1 it is "faster", and otherwise "no difference seen". The slower ones stand first
- Given the ratio to the app with the same duties, when the operation is not "slower", then the aim is "met", and otherwise "missed". Given the ratio to Payload as it comes, when its whole interval is at most 1.5, then the aim is "met". If the whole interval is above, it is "missed", and otherwise "unclear"
- Given any aim is missed or unclear, when the result is shown, then its first lines name each such operation
- Given I choose MariaDB, when I start it, then it fails with `compare.database_not_supported`, and says that Payload does not list it

### S-066.3: Measure over HTTP (APIs and sign-in)

As an app developer, I see what a client would see, so that the answer fits my app.

Acceptance criteria:

- Given both apps run as their own docs say for production, when I start the comparison, then each operation is one request, with a token, and the answer holds
  the same fields on both sides
- Given 1, 10 and 50 requests at once, when it ran, then each step has the median, the 95th percentile, the requests in a second and the share of errors, for each app
- Given one side answered more than 1 in 1,000 requests of a step with an error, when the result is shown, then this step has no ratio, and says why: an error is quick. For the refused change, only the answer for a ticket that the person may not see is right. Everything else counts as an error, also that a token has ended
- Given a side refuses requests because of a limit on calls, when that happens, then the run stops with `compare.wrong_settings`. Such limits are set so high on both that they
  never count, and the result says so
- Given it ran, when I read the result, then it also has the highest memory of each app, and how long each took from its start to its first answer
- Given the ratio of a step with its interval, when the result is shown, then the aim is "met", "missed" or "unclear" for each step by itself, by the rules of S-066.2. A step without a ratio is "unclear"

### S-066.4: Believe it (Data)

As an app developer who knows Payload, I can check that it was treated fairly, so that I trust the result.

Acceptance criteria:

- Given the result, when I read it, then it names both versions, each setting of Payload that differs from its default and why, and the points of its advice on speed that
  were followed or not
- Given the framework and Payload need an index for an operation, when the data is created, then both have it
- Given a list, when it is read, then both count the total, or neither does
- Given the run, when it goes on, then neither app sends anything to the internet, also no data on its use
- Given the framework is slower in every operation, when the result is shown, then it says so in its first line

## Limits

- **Everything in S-047.4 and its "Limits"** holds here too, with the same errors: the pairs, the check of the method, one run at a time, an empty database, no
  names, paths or passwords in a result. `compare.database_not_supported` comes before all others.
- **Many at once:** each step runs 60 seconds after warming up, five times for each app, in turns. The interval comes from these five. The program that asks has processors of its own.
  60 seconds, five, 1, 10, 50 and 1 in 1,000 are first values, to be corrected after the first run.
- **The version of Payload** is the newest stable one whose packages were checked, and stands fixed in the comparison. It is raised before each release that shows a result, never to a beta.
- **Before a result is shown to anybody outside,** somebody who works with Payload and did not write the comparison looks for a faster way.
- **Tokens** are made for the run and end with it.
- **1.5** is the number of S-047.2, taken as the price of history and safety. Nobody has measured it. The aim is not changed because a result misses it.
- **What the result does not say:** which one is better, how fast other apps are, or what screens cost.

## Both databases

PostgreSQL only. What the framework costs on MariaDB is in S-047.

## Not included

- Other frameworks, and other versions of Payload.
- Drafts, languages, files and searching for words.
- Publishing a result.
- How long it takes to build the app.

## Open questions

None.

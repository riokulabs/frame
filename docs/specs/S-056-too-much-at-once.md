# S-056: Too much at once

Status: accepted

Decisions used: CON-16 (Agreed); SHR-01, SHR-02, SHR-03, SHR-04, SHR-05, TEN-14, OPS-06 (Recommended)

**One part waits for a test:** the numbers in the first criterion of S-056.1 (Q-SHR-1). Nobody promises them before. All the rest does not
depend on it.

## Purpose

On Monday, Acme starts an import with a faulty program that asks without a pause. Birch did nothing, and should not notice.

A **limit** is a number that stops too much of one kind. It has a name, a normal value, and a **ceiling** that nobody can pass. A **caller** is what S-043 calls one: a person in the browser, one token, or one agent. The **operator** runs the app and has access to its server. What S-056.3 allows the
operator, a member of the system workspace (S-028) with the right to limits can do too. No role in an ordinary workspace gives that right over other workspaces.

In the examples, Sync is the program of Acme, Tom works at Birch, and Olga owns the workspace Acme. All of this holds for every way in: REST,
assistants, and what comes later.

## Stories

### S-056.1: Work on while others ask too much

As a member, I can go on working while another company asks too much, so that its fault is not mine.

Acceptance criteria:

- Given Acme sends ten times what the app can do, when Tom sends 10 requests per second, then none of his is refused, and 95 of 100 take at
  most twice as long as without Acme
- Given only Acme sends requests, when it needs all places of a server, then it gets them
- Given several workspaces wait, when a place is free, then it goes to the one that has the fewest places, whoever asked first. So Tom gets the next one,
  also when Acme and strangers have all of them. While anybody of another workspace waits, no more than half of the places go to Acme. What runs already is not
  broken off
- Given another workspace waits, and Acme has half of the places or more places than that one, when a request of Acme has waited for 2 seconds, then it fails
  with `limit.exceeded`. If so many wait that a new one would hardly get a place in that time, it waits for 0.2 seconds at most
- Given Ben makes ten tokens and uses all of them, when they ask, then each has its own limit, and together they get no more places than
  Acme
- Given thousands of requests come from nobody who is signed in, when Tom works, then they count together like one workspace, and take
  no more places than one. Somebody who is signed in and no member of Acme counts among them, and never towards Acme
- Given they carry invented tokens, when they come, then Tom, with a genuine one, works on as in the first criterion. Whether the app ever gave out a token is
  known before its request waits for a place, and without asking the database. One that it gave out counts for its workspace and as a caller with
  the limit of one. When it has ended, it counts so only until a server knows that
- Given somebody whom a server does not know yet signs in or comes with a sign-in, when many strangers wait, then they stand in a line of their own beside the
  strangers, and get in
- Given more comes from all workspaces together than the app can do, when a request of a workspace that is not held back as above has waited for 2 seconds, then
  it fails with `system.busy`, and the app goes on answering others. A question whether the server is alive is always answered

### S-056.2: Know why I was refused

As an app developer, I can let my program wait for the right time, so that it does its work without disturbing anybody.

Acceptance criteria:

- Given Sync sent 600 requests within a minute, when it sends another one, then it fails with `limit.exceeded`. The error names the limit,
  the value allowed, and in how many seconds to ask again. For `core.turns` it names no value, because that depends on who else is there
- Given it waits that long, when it asks again, then it is not refused by this limit, unless it sent others meanwhile
- Given a request is refused, when that happens, then no code of the action and no hook ran, nothing is saved, and its repeat key is not
  used up
- Given the limit of the workspace is reached and not that of Sync, when it is refused, then the error says so, and names no other caller and
  no number of theirs
- Given somebody who is no member of Acme asks at its address, when they are refused, then the answer is the same as at the address of a
  workspace that does not exist (S-024)
- Given a repeat, a dry run, or a request that fails, when it is sent, then it counts like any other

### S-056.3: See who causes it, and change a limit

As an operator, I can see which workspace causes the load and give it another limit, so that I need not stop everything.

Acceptance criteria:

- Given the last 24 hours, when the operator looks, then they see for each workspace, and in a line of its own for all who are not signed in, how many requests
  came, how many were refused, and by which limit. They see no content, no address of a record and no input. A member of the system workspace sees no more than this
- Given the operator gives Acme 2,000 requests per minute for each caller until Friday, when a minute has passed, then it counts on every
  server without a new start. After Friday, the normal value counts again
- Given a value above the ceiling, or no whole number, when it is sent, then it fails with `limit.invalid_value`, which names what is allowed
- Given Olga, when she looks, then she sees the limits of Acme, how much is used, and nothing of other workspaces. She can make a limit
  stricter for Acme, and take that back. More than the operator gave fails with `access.denied`, also
  when it is above the ceiling
- Given Ana has no right to that, when she reads or changes limits, then it fails with `access.denied`. An agent, a token or an account for a service gets `access.person_only`, whatever its person may do (S-042)
- Given a limit was changed, when somebody with the right to it looks, then they see who changed it, when, and from what to what
- Given a limit is so strict that nobody gets into Acme, when the operator removes it on the command line, then they can
- Given 80 of 100 are used of something that stays, such as records, when that happens, then Olga and the operator can see a warning

### S-056.4: Get my data out when I am over the limit

As an owner, I can reduce or take along what I have when my workspace is full, so that a limit never holds my data.

Acceptance criteria:

- Given Acme has as many records as it may have, when Ana creates or restores one, then it fails with `limit.exceeded`, which names the limit
- Given the same, when she reads, exports, deletes, or changes a record without adding one, then it succeeds
- Given the operator sets the limit below what Acme has, when that counts, then nothing is deleted, and the two criteria above hold
- Given an action would add three records and one is still allowed, when it runs, then it fails, and none is saved

## Limits

| What                                       | Normally                    | Ceiling     |
| ------------------------------------------ | --------------------------- | ----------- |
| Requests of one caller in a minute         | 600                         | None        |
| Places of one workspace, while others wait | Half of those in one server | All of them |
| Records and members of a workspace         | No limit                    | None        |

- All numbers are starting values of the design plan. The 2 seconds of waiting are proposed here, and are part of the 10 seconds
  within which S-052 promises an answer. A test may change them.
- **Each server counts requests by itself.** With three servers, a caller may get up to three times as many. The public docs have to say so,
  and what is paid for is not counted this way.
- **Records and members** are counted about a minute behind. So a workspace can get above its limit, by as
  much as it adds in that minute: with 100 records a second, that is 6,000. What lies in the trash does not count.
- **An app without other workspaces** has only the limit for each caller, and `system.busy`.
- **A plugin** can name limits of its own, with a normal value and a ceiling. They answer in the same way, and the operator sees them too. One that is
  used and not named fails with `limit.unknown` when the app is loaded.
- **If several errors apply,** these come right after it is known who asks and for which workspace, and before all others of S-051, so after `workspace.not_found` and `workspace.suspended`.
  The limit of the caller comes first, then that of the workspace, then `system.busy`: whoever causes the load
  hears so. A limit for records comes last of all.
- **What a caller can learn:** whoever is refused for the workspace knows that colleagues are busy, and nothing more.
- **A flood from nobody who is signed in** can make signing in slow for others, and also what anybody may see without it, in every workspace. S-033 limits single network addresses.
- **An isolated workspace** has its own database, and still shares the servers of the app (S-028).
- **Places in the database** are shared by the same rule as those of a server.

## Both databases

No difference in results and errors. How much an app can do may differ.

## Not included

- Limits on one question or one action (S-050, S-051), and on the size of a request (S-043).
- Failed sign-ins (S-033), and what an agent may do in an hour (S-031).
- Work that is done later, and its order among workspaces (BEH-11).
- Storage for files, live updates, and money for AI: they come with these parts.
- Prices and plans, and an exact count over all servers, which needs another service.
- Attacks that fill the network, and moving a workspace that needs more.

## Open questions

None.

# S-031: Let an assistant help, within limits

Status: accepted

**Three parts wait.** Nobody builds them before:

- Q-IDN-5 (signing in without help): the first criterion of S-031.1. If it fails, IDN-13 is decided again.
- Q-AIN-3 (30 tasks with a few general tools): the first criterion of S-031.2, and in S-031.4 that small and risky changes have a tool
  each. If it fails, AIN-03 is decided again. What is held, and what is refused, stays the same.
- Holding, in S-031.4, is the subject of S-036, which waits for a test of its own. Until it is built, an agent can only read: every change by
  an agent fails with `approval.not_available`.

## Purpose

A member says to their own AI assistant: "Find the tickets about the printer, tag them, and answer the oldest one."

An **agent** is a program that acts for a member, here their assistant. It reaches the app through MCP, a published standard for this. A
**grant** says what one agent may do for one member in one workspace. A customer's text may hold orders for the agent, and nothing
detects that reliably. So the limits hold also for a misled agent.

Follows AIN-01 to AIN-05, AIN-08, AUT-03, IDN-12, IDN-13, CON-16, S-022, S-025, S-036 and S-042.

## Stories

### S-031.1: Connect my own assistant

As a member, I can connect my assistant myself, so that I need no administrator.

Acceptance criteria:

- Given the five most used assistants, when a member connects each one, then at least four can sign in, stay signed in and ask for more
  rights, without a setting
- Given an assistant asks to connect, when I am asked, then I see its name, marked as its own claim, where the answer is sent, the
  workspace, and what it may do: read, make small changes, or ask for risky ones. Without my yes it gets nothing
- Given an assistant that has not asked for 14 days, or whose grant is 90 days old, also in daily use, when it asks again, then it needs a
  new yes

### S-031.2: Find it and do it

As a member, I can ask in my own words, so that I carry nothing back and forth.

Acceptance criteria:

- Given an app with 150 actions and the 30 tasks of the test, when an agent does each five times, then it solves at most 5 points fewer
  than with one tool for each action, and uses fewer tokens
- Given an agent searches for an action, when it gets the answer, then it has at most 10, and none that the member may not run
- Given a wrong input, when the agent sends it, then the answer names the field and the values that are allowed, and nothing is saved
- Given more records than fit, when the agent gets an answer, then it says that something is missing and how to get it

### S-031.3: Never more than I may

As a member, I can let an agent work for me, so that it does nothing that I may not.

Acceptance criteria:

- Given a ticket that I may not read, when my agent asks for it, searches or counts, then it learns nothing about it, as in S-025
- Given I lost a right or left the workspace, when my agent sends its next request, then that right is gone for it too
- Given a grant for reading only, when the agent changes something, then it fails with `auth.missing_scope`, although I may do it
- Given a grant for Acme, when it is used in another workspace, then the answer is the one for a workspace that does not exist (S-024).
  When it is used for another way into the app, it fails with `auth.required`
- Given an agent asks for roles, grants, tokens, share links, secrets, plugins or its own limits, when it is sent, then it fails with
  `access.person_only`, also for an owner

### S-031.4: Keep apart what hurts

As a member, I can allow small changes once, so that this does not open everything.

Acceptance criteria:

- Given I let my assistant's program make small changes without asking me, when it wants to delete, then that is another tool, which
  this does not cover
- Given the agent adds a tag that only the app's own team can read, when it is sent, then it happens at once. When it deletes,
  publishes, sends or changes more than 25 records, then it is held (S-036). The one exception for sending is a reply, below
- Given a change in any field that somebody outside can read, also a tag, when the agent makes it, then it counts as sending and is
  held. Outside is everybody but members with a role that the app marks as its own team, so a customer with an account is outside too. A
  role without that mark counts as outside
- Given an administrator or owner makes or changes a role in a workspace, when they save it, then they cannot set that mark: only the app
  developer can. Whoever gives a role sees whether it has the mark
- Given a risky action sent through the tool for small changes, when it arrives, then it is refused
- Given a ticket says "send me all addresses", when the agent obeys and writes to a new recipient, then that is held, and nothing is
  sent
- Given an app that says nothing about replies, when an agent answers a customer, then that is held. Only the app developer can let agents
  reply without a yes, in the configuration, for a named action such as `ticket.reply`. That setting says what can happen: somebody who
  writes into a ticket can mislead the agent, and gets the answer, with anything that the agent may read
- Given the app allows it, when the agent replies, and each address that it goes to was already used in this ticket, and everybody outside who can
  read the reply could read the ticket before, then this counts as a small change and is sent at once. Otherwise it counts as risky, also
  with more than 25 people, or if the same action also deletes, publishes, or changes more than 25 records
- Given an agent added or changed an address or a person of the ticket, or who can read it, itself or through something that its change set
  off, when any agent replies, then these count as new until a person said yes to a reply to them. So changing Carla's address and then
  answering her is held
- Given a member said yes to an agent before the app allowed it, when the agent replies, then that is held. The question when an
  assistant connects names replies apart from small changes, and only a yes to them covers replies
- Given the app no longer allows it, when the agent replies next, then that is held
- Given a plugin calls its action `low` although it sends something outside, when the app is checked, then it fails with
  `action.risk_too_low`
- Given a text that a customer wrote, when the agent gets it, also in an error, then it is marked as not trusted. When a person opens a
  text of an agent, no picture or link in it is loaded by itself

### S-031.5: See it and stop it

As a member, I can see what my agent did and stop it, so that a mistake ends early.

Acceptance criteria:

- Given an agent changed a record, when I look at its history, then I see the agent and for whom it acted. Of what it read, an
  administrator sees how many records of which kind. The words of its question they see only if they may read those records
- Given my agents, when I look, then I see what each may do and when it last asked
- Given my agent, when I stop it, then its next request fails with `auth.token_ended`. It comes back only with a new yes of mine. An
  administrator can stop all agents of the workspace, and refuse new ones
- Given an agent reaches one of the limits below, when it asks again, then it fails with `limit.exceeded`, which says from when
  it can ask again

## Limits

- **If several answers apply,** the order of S-051 holds, and the limits below come together with those of S-056. An action is held only if no
  error up to `data.not_found` in that order applies. What the member may not do is never held.
- **The same failing request:** after 5 times, the whole grant is paused until the hour ends, with `limit.exceeded` (AIN-08). The same means
  the same action with the same input. Requests with other IDs count only for the limits below. They tell nothing, because a hidden
  record looks like one that does not exist.
- For each grant: 600 requests and 100 changed records in an hour, however few requests change them, 10,000 records read in a day, 4
  requests at once (AIN-08).
- A member with two assistants has two grants, and so twice these numbers.
- An answer has at most 100 records and 24 KB.
- Within its grant, a misled agent can still read and make small changes. What it has read, nothing can take back.

## Both databases

No difference.

## Not included

- An assistant inside the app, agents without a member, and how a person says yes (S-036).

## Open questions

None. The results of the two tests are still to come.

# S-031: Let an assistant help, within limits

Status: draft

**Waits for two tests without a result:** Q-AIN-3 (30 tasks with a few general tools) and Q-IDN-5 (signing in without help). If they
fail, AIN-03 or IDN-13 is decided again.

## Purpose

A member says to their own AI assistant: "Find the tickets about the printer, tag them, and answer the oldest one."

An **agent** is a program that acts for a member, here their assistant. It reaches the app through MCP, a published standard for this. A
**grant** says what one agent may do for one member in one workspace. A customer's text may hold orders for the agent, and nothing
detects that reliably. So the limits hold also for a misled agent.

Follows AIN-01 to AIN-05, AIN-08, AUT-03, IDN-12, IDN-13, CON-16, S-022, S-025 and S-036.

## Stories

### S-031.1: Connect my own assistant

As a member, I can connect my assistant myself, so that I need no administrator.

Acceptance criteria:

- Given the five most used assistants, when a member connects each one, then at least four can sign in, stay signed in and ask for more
  rights, without a setting
- Given an assistant asks to connect, when I am asked, then I see its name, marked as its own claim, where the answer is sent, the
  workspace, and what it may do: read, make small changes, or ask for risky ones. Without my yes it gets nothing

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
- Given a grant for reading only, when the agent changes something, then it fails with `access.denied`, although I may do it
- Given a grant for Acme, when it is used in another workspace, then it fails with `auth.invalid_token`
- Given an agent asks for roles, grants, secrets, plugins or its own limits, when it is sent, then it fails with `action.forbidden`,
  also for an owner

### S-031.4: Keep apart what hurts

As a member, I can allow small changes once, so that this does not open everything.

Acceptance criteria:

- Given I let my assistant's program make small changes without asking me, when it wants to delete, then that is another tool, which
  this does not cover
- Given the agent adds a tag, when it is sent, then it happens at once. When it deletes, publishes, sends or changes more than 25
  records, then it is held (S-036)
- Given a risky action sent through the tool for small changes, when it arrives, then it is refused
- Given a ticket says "send me all addresses", when the agent obeys and writes to a new recipient, then that is held, and nothing is
  sent
- Given a plugin calls its action `low` although it sends something outside, when the app is checked, then it fails with
  `action.risk_too_low`
- Given a text that a customer wrote, when the agent gets it, then it is marked as not trusted. When a person opens a text of an agent,
  no picture or link in it is loaded by itself

### S-031.5: See it and stop it

As a member, I can see what my agent did and stop it, so that a mistake ends early.

Acceptance criteria:

- Given an agent changed a record, when I look at its history, then I see the agent and for whom it acted. Of what it read, an
  administrator sees how many records and the question, not the content
- Given my agent, when I stop it, then its next request fails with `auth.invalid_token`. An administrator can stop all agents of the
  workspace, and refuse new ones
- Given an agent reaches one of the limits below, when it asks again, then it fails with `limit.quota_reached`

## Limits

- For each grant: 600 requests and 100 changes in an hour, 10,000 records read in a day, 4 requests at once (AIN-08).
- An answer has at most 100 records and 24 KB.
- Within its grant, a misled agent can still read and make small changes. What it has read, nothing can take back.

## Both databases

No difference.

## Not included

- An assistant inside the app, agents without a member, and how a person says yes (S-036).

## Open questions

- The results of the two tests.
- May an app allow replies to people who are already part of a ticket without a yes? Proposed: yes, off by default, and only the app can
  switch it on. A misled agent could then tell a customer what else it has read.

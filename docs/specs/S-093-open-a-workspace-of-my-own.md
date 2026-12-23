# S-093: Open a workspace of my own

Status: accepted

Decisions used: TEN-01, TEN-03, IDN-01, IDN-02 (Agreed)

## Purpose

Mia runs a small rental shop and finds a booking product at ten at night. She signs up. Being signed in opens nothing (S-033.4), and only
the people who run the platform may create a workspace (S-028.2). So she waits until morning, or looks elsewhere.

Olga is the **operator**: she runs the app and has access to its server. She can decide that customers open their workspace themselves.
Then Mia names her shop and owns it at once. Until Olga decides so, all of S-028.2 holds.

This holds for an app that allows more than one workspace (S-028.3). Letting strangers into the only one is S-089.

## Stories

### S-093.1: Begin at once

As a user, I can open a workspace and own it, so that I can start working the evening I find the product.

Acceptance criteria:

- Given Mia is signed in with a proven address, when she opens `mias-tents`, then it exists, she is a member and its only owner, and her
  next request there works. Nobody invited her, and no mail was needed
- Given it is hers, when she asks for anything outside it, then she has what she had before: nothing of another workspace, and nothing of
  the system workspace
- Given Mia is no member of anything, or a member or owner of others, when she opens one, then it works in the same way
- Given creating stops halfway, when Mia asks again with the same name, then it goes on, and there is one workspace. Until it is ready,
  it is open to nobody, and she is not told that it is
- Given the same, when somebody else asks for this name, then it is taken for them. They never get what Mia began
- Given two people ask for the same name at the same moment, when both are done, then one owns it, and the other was told that it is taken
- Given Mia sends the same request twice, when both are done, then she has one workspace, and both answers name it
- Given a member of the system workspace, when they try to open one for themselves in this way, then it fails with
  `workspace.invalid_owner`, as in S-028.2
- Given an agent, a token or a plugin asks for Mia, when it arrives, then it fails with `access.person_only`: only she herself can

### S-093.2: Take a name that is free

As an operator, I can keep names back, so that nobody pretends to be me or another customer.

Acceptance criteria:

- Given a name that a workspace has, that a deleted one had (S-040.4), or that I kept back, when Mia asks for it, then all three give the
  same `workspace.name_taken`. She does not learn which it is, or whose
- Given a name in a wrong form, when she asks, then it fails with `workspace.invalid_name`, which says what a name may look like
- Given I kept back nothing, when somebody asks for a name that the framework keeps back, such as `admin`, `api` or `www`, then it is
  taken. The guide lists them
- Given Mia asks for one name after another, when 20 were refused within an hour, then the next fails with `limit.exceeded`. Otherwise
  she could find out who my customers are

### S-093.3: Decide whether, and how many

As an operator, I can allow it within limits, so that a robot does not fill my platform overnight.

Acceptance criteria:

- Given I decided nothing, when Mia tries, then it fails with `access.denied`, whatever name she gives
- Given I allow it while the app has only one workspace (S-028.3), when it starts, then it fails with `settings.invalid_value`, which
  names the setting. A plugin or a member can neither set nor change it
- Given Mia opened 3 workspaces that are not deleted, when she asks for a fourth, then it fails with `limit.exceeded`. Those into which
  somebody invited her do not count, and one that she gave to somebody else does
- Given she opened 3 within 24 hours, when she asks for another, then it fails in the same way, also if she deleted them
- Given 100 were opened in this way within 24 hours by all people together, when somebody asks, then it fails in the same way, and the log
  and the state say so. What I create myself does not count and still works
- Given Mia asks for a database of her own, when it arrives, then it fails with `access.denied`. In this way there are only shared ones
- Given sign-ups are not limited yet (S-033.2), when the app runs in production, then nobody opens a workspace in this way

### S-093.4: See it, and end it

As an operator, I can see who opened what, so that I can stop somebody who does harm.

Acceptance criteria:

- Given Mia opened a workspace, when a member of the system workspace lists the workspaces, then they see with it that a customer opened
  it, which account, and when. They see no record in it, as before
- Given I no longer allow it, when no process with the old settings runs any more, then nobody opens one in this way. Those that are there
  stay, with their owners
- Given a workspace that Mia opened was suspended (S-040), when she asks for another, then it fails with `access.denied`, until that is over
- Given a workspace is deleted, when somebody looks at what is left, then S-040.4 holds: her account is not named with it any more. How many
  she opened within 24 hours still counts

## Limits

- **3, 20 and 100** are starting values, set here. The operator can change them.
- **One that is only half made** counts from the beginning. Going on with it is never a new one, so no limit stops that.
- **Another account is another person.** Whoever wants more can sign up with a second address, and the app cannot tell. The limit for all
  together holds then.
- **Names that look alike,** such as `mias-tent` and `mias-tents`, are not found. The operator can keep names back, and suspend.
- **If several errors apply,** the order is `auth.required`, `access.person_only`, `access.denied`, `workspace.invalid_owner`,
  `limit.exceeded`, `workspace.invalid_name`, `workspace.name_taken`.
- **Only users of the group** that the app's workspaces accept (IDN-01).

## Both databases

No difference.

## Not included

- Paying, plans and trial periods. Filling a new workspace with examples.
- A workspace with a database of its own, opened by a customer.
- An address of its own for a workspace, and giving it another name.
- Owners who delete their workspace themselves (S-040 has it under "Not included" too).
- Joining a workspace that exists (S-059), and asking to be let in.
- Screens.

## Open questions

None.

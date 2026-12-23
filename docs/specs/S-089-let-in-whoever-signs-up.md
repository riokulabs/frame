# S-089: Let in whoever signs up

Status: accepted

Decisions used: IDN-01, IDN-02, AUT-01 (Agreed)

## Purpose

Ana wants to report a broken heater to a shop. She signs up at its help desk, and nobody there knows her. Being signed in opens nothing
(S-033.4), so today she sees nothing until somebody adds her by hand.

Olga is the **operator**: she runs the app and has access to its server. She can name one role for everybody who signs up. Then Ana
is a member with this role as soon as she is signed in. If Olga names none, nobody gets in this way.

This holds for an app with one workspace. How somebody signs up and proves their address is in S-033, how somebody is invited in S-059.

## Stories

### S-089.1: Get in without waiting for anybody

As a user, I can use the app as soon as I have signed up, so that nobody has to add me first.

Acceptance criteria:

- Given the operator named the role `customer`, when Ana opened the link in her mail and chose her password, then she is a member with
  the role `customer`, and her next request may do what this role allows
- Given Ana asked to sign up and has not proven her address, when anybody asks for anything with it, then she is no user and no member
- Given Ana signed up before a role was named, when she signs in the next time, then she is a member as well. A request with an older
  sign-in does not make her one
- Given Ana signs in from two browsers at the same moment, when both are done, then there is one member
- Given making her a member fails, for example because the database stops, when she signs in again, then she is a member. She is never
  one without the role
- Given Ana is a member already, with whichever roles, when she signs in, then her roles are as before. She does not get the role
  of the setting in addition, also if somebody took it from her
- Given Ana makes her account by accepting an invitation (S-059.2), when she is in, then she has the roles of the invitation alone
- Given Ana got in this way and has an open invitation, when she accepts it, then she is the same member and has its roles as well. So
  an invitation still works for somebody who has to sign in first

### S-089.2: Decide what everybody may do

As an operator, I can name the one role that everybody gets, so that a stranger never has more than I gave to all.

Acceptance criteria:

- Given no role is named, when somebody signs up, then they are no member, and each request gets the answer for a workspace that they may
  not see (S-024), except for what is open to everybody (S-091.1)
- Given I name `owner`, or a role that the app does not have, when the app starts, then it fails with `settings.invalid_value`, which
  names the setting. A plugin or a member can neither set nor change it
- Given I name a role and signing up is turned off (S-033.4), when a stranger tries, then it still fails with `access.denied`: the role
  opens no door by itself
- Given I name a role and more workspaces are allowed (S-028.3), when the app starts, then it fails with `settings.invalid_value`:
  nobody could say into which one a stranger belongs
- Given a stranger sends a role, a workspace or any other wish with signing up, when they get in, then they have the role that I named,
  and nothing else
- Given nobody owns the app yet, when a stranger gets in, then they are no owner. The first owner comes as in S-059.1
- Given the role gets more or fewer rights in a later release, when somebody who came in this way asks, then the rights of now count,
  as for every member

### S-089.3: Close it, and keep out whom I removed

As an operator, I can stop letting people in, so that a mistake or a wave of strangers ends when I say so.

Acceptance criteria:

- Given I take the role out of the settings, and no process with the old ones runs any more, when somebody signs up or
  signs in who is no member, then they do not become one
- Given the same, when somebody asks who came in before, then they are still a member with their roles. I take these away as from every
  member
- Given I name another role, when somebody comes in after that, then they get the new one. Whoever is in keeps theirs
- Given Ana was suspended, when she signs in, then she stays suspended
- Given Ana was removed or left by herself, when she signs in or proves her address once more, then she is no member. Only somebody who
  may manage members can let her in again, with an invitation
- Given Ana came in this way, when an owner reads the history, then it says when, with which role, and that nobody in person let her in

## Limits

- **Another account is another person.** Whoever was removed can sign up with a second address, and the app cannot tell. An app that must
  keep people out does not let in strangers.
- **What each one may see** is up to the role: "only my own tickets" is a condition in it (S-025).
- **Signing in** is every way that makes a new sign-in, also choosing a new password. Only users of the group that the workspace accepts
  get in (IDN-01).
- **How often one can sign up** is limited in S-033.2.
- **In production** nobody signs up before the limits of S-033 are there. In development, all of this holds from the beginning.

## Both databases

No difference.

## Not included

- An app in which each customer has a workspace of their own, and a stranger starts one. That needs a spec of its own.
- Asking to be let in, and approving it. Letting in only the addresses of one company.
- More than one role, reading without an account, and removing many people at once.

## Open questions

None.

# S-061: The life of a token

Status: accepted

Decisions used: IDN-02, IDN-11, AUT-03, TRU-01, CON-16

## Purpose

The web shop of Acme writes orders into the app with a token. It must not work for ever, must not end without a word, and Ben has to be
able to replace it while the shop is open.

A **token** lets a program in without a person. It belongs to a member, or to an **account for a service**, which belongs to the
workspace. What it may do stands in S-042. Its **secret** is what the program sends. Ben is an administrator of Acme, and manages its accounts for services.

## Stories

### S-061.1: Give every token an end

As an owner of a workspace, I can rely on it that every token ends, so that a forgotten one is no danger for ever.

Acceptance criteria:

- Given somebody makes a token without naming an end, when it is made, then it ends after 90 days. An end more than one year away, or in
  the past, fails with `input.invalid`
- Given a token has ended, when a program uses it, then the request fails with `auth.token_ended`, and nothing is done. A secret that no
  token has gets `auth.required`
- Given the app developer sets a shorter longest time, when the app runs with it, then it counts for the tokens that exist too. None of
  them ends within the next 14 days because of it, and none lives longer than before
- Given a token, when 14 days are left, and again when 1 day is left, then its member gets a mail, or the contact of its account does.
  The mail names the token and never holds the secret. A token made for a shorter time gets only the mails that still fit
- Given a request began before the end, when the token ends, then the request is finished

### S-061.2: Replace it while everything runs

As a member who looks after a program, I can replace its secret without a break, so that no order is lost.

Acceptance criteria:

- Given Ben replaces the secret of the shop's token, when he gets the new one, then both work, the old one for 7 days or for a shorter
  time that he chose, also none
- Given both work, when Ben looks at the token, then he sees which one was used last and when, so he knows whether the shop has changed
- Given Ben replaces it again within that time, when the third is made, then the first ends at once: never more than two work
- Given a token is replaced, when that is done, then its new end is as far from now as it was made for, and never further than the
  longest time from now. Ten replacements on one day move it no further than one
- Given the token of an account, when Ben replaces its secret, then he needs all the rights that it has (S-042.1), and these stay as
  they are
- Given a token of Ana herself, when Ben or an owner wants to replace its secret, then it fails with `access.denied`: they would act as
  Ana. They can stop it (S-061.4), and only Ana gets a new secret
- Given two people replace it at the same moment, when both are done, then one succeeded, and the other got `data.version_conflict` and
  no secret
- Given a token that has ended or was stopped, when somebody wants to replace it, then it fails with `auth.token_ended`: they make a new
  one

### S-061.3: See what is there

As an administrator, I can see every token of Acme, so that I can remove what nobody needs.

Acceptance criteria:

- Given tokens of members and of accounts, when Ben lists them, then he sees for each its name, the first characters by which it is
  recognized, whose it is, what it may do, when it was made, when it ends, and when it was last used, right to the hour
- Given a token was not used for 90 days, or never since it was made 90 days ago, when Ben lists them, then it is marked
- Given a member without that right, when they list tokens, then they see only their own. When they ask for another one by its ID, the
  answer equals the one for an ID that nobody has
- Given a token of Ana for Acme, when it is used for Birch, where she is a member too, then the answer is the one for a workspace that
  she may not see: a token counts in one workspace

### S-061.4: Stop it at once

As a member, I can stop a token, so that a lost one opens nothing.

Acceptance criteria:

- Given Ana lost a computer, when she stops her token, then the next request with it fails with `auth.token_ended` on every server. Ben
  can do the same for every token of Acme, except that of somebody who holds more than he does: that fails with
  `access.not_held` (S-042.1)
- Given a stopped token, when anybody wants to start it again, then there is no way to do so
- Given a stolen token began an export, a bulk change or other work for later, when it is stopped, then what still waits never starts, and what runs ends before its next portion, with
  `auth.token_ended`. Whoever stopped it sees what was ended, and what had been saved before, as far as they may read it. That stays. The same holds when an account is removed, when an agent is stopped, and when a
  secret is replaced and the old one ends at once by choice: then for the work that the old one began
- Given a token reaches its end by itself, or its old secret does after a replacement, when work that it began still runs, then that goes on, within the rights of today
- Given a token has ended by itself, or an old secret of it no longer counts, for whatever reason, when somebody who may stop the token says that it was stolen, then the work that it or that old secret began
  and that still waits or runs ends in the same way, and they see the same list. Stopping a token that has ended already is no error
- Given the app cannot look up a token, or whether its person is still a user, because the place where that is stored cannot be reached, when the token is used, then the request fails with
  `system.busy`, also on a server that checked it a moment ago. It is never treated as one without a token. Work for later waits until it can be looked up. An account for a service has no person behind it, so for it only
  the token and the account count
- Given a program sends its token in the address of a request, when it arrives, then it fails with `auth.required`, also with the right
  secret, and the log does not have it
- Given a token of this framework lies in a text, when a program looks for lost secrets, then it can recognize it by its form alone,
  without asking the app
- Given any of this was done, when Olga, or whoever may see that token (S-061.3), reads the history, then it says who made, replaced or stopped which token, and when

### S-061.5: Let a program stand on its own

As an administrator, I can give a program an account of its own, so that it works on when a person leaves.

Acceptance criteria:

- Given Ben makes the account `shop` with roles that he holds, when it is saved, then it has a name, a contact who is a member of Acme,
  and no way to sign in as a person
- Given Tom is the contact and is suspended or leaves, when that happens, then `shop` works on. It is marked "no contact" until it has
  another one, and the owners get the mails of S-061.1 until then. It is also marked "secret known to somebody who left" until its
  secret is replaced (S-042.4). A new contact does not take away this second mark
- Given `shop` changed a record, when somebody reads the history, then it names `shop` and which token
- Given Ben removes an account, when its next request arrives, then it fails with `auth.token_ended`. Its name stays in the history
- Given a member without the right to manage these accounts, when they make, change or remove one, then it fails with `access.denied`.
  An agent, a token and another account get `access.person_only` (S-042.2)
- Given Ben last proved who he is more than 10 minutes ago, when he makes or replaces a secret, then it fails with
  `auth.step_up_required`

### S-061.6: Leave no side door open

As an owner, I can rely on it that a token does not outlive the reason for it, so that nobody who left, and no thief, stays in for a year.

Acceptance criteria:

- Given Acme lets its staff in only through the service of the company (S-045), when Ana last signed in to Acme more than 30 days ago in a way that Acme accepts, then her tokens and agents for Acme
  fail with `auth.sign_in_needed`. After she has signed in, the same ones work again. Until then, the accounts for services whose secret she may know are marked as if she
  had left (S-042.4). She gets a mail 7 days and 1 day before. If the service reports that she left, they fail at once (S-045.3)
- Given Acme begins to allow only this way, when Ana has tokens already, then the 30 days count from that day
- Given an account for a service, when the same holds, then it works on: nobody signs in for it
- Given an agent whose access is renewed with a secret that counts once, when that secret comes a second time, then both the old and the new one end, with everything that was made from them: two have it. The next request fails
  with `auth.token_ended`, Ana gets a mail that names the agent, the history says so, and the agent comes back only with a new yes of hers. Work that it began ends as in S-061.4
- Given the answer to a renewal was lost on the way, when the same secret comes again within one minute, and nothing that the first answer held was used yet, then this is no theft: there is a new answer, and what the
  first one held no longer counts. If somebody uses that later, then both end as above

## Limits

- **90 days, one year, 7 days** and the mark after 90 days are from the design plan. The mails before an end, the 30 days and the minute of S-061.6 are starting values.
- **The secret is shown once** (S-042), and the app keeps nothing from which it could be read.
- **Order of errors:** a suspended person comes before an ended token: `auth.principal_inactive`, then `auth.token_ended`, `auth.sign_in_needed`, then
  what S-042 says. If something cannot be looked up, `system.busy` comes before all of them.
- **Work that others do because of a saved change,** such as that of a plugin or a receiver, is not work of the token, and goes on. Signing out or closing a sign-in ends no work either.
- **A stolen renewal secret** is noticed when its agent comes back. If the agent never does, nobody notices the thief until somebody stops the agent.
- **A program that renews from two places at once** can look like a theft. It has to renew in one place.
- `auth.token_ended` and `auth.sign_in_needed` are given only to somebody who sent the right secret. They say nothing about when or why.
- Whoever has the secret can use it. The app cannot tell them from the program.

## Both databases

No difference.

## Not included

- What a token may do (S-042), and how many requests it may send.
- How assistants get theirs, and how long one lasts until it is renewed.
- Limiting a token to certain network addresses.
- Asking a public code store to report lost tokens.
- Screens.

## Open questions

None.

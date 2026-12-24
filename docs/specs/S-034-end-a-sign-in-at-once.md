# S-034: End a sign-in at once

Status: accepted

Decisions used: IDN-01 (Agreed); IDN-04, IDN-05, IDN-06, TEN-07 (Recommended)

**Two parts wait:** what rests on signing in through a company (S-045), because its test failed (Q-IDN-2), and what rests on a yes to an agent (S-036).
Nobody builds these before. The rest does not depend on them.

## Purpose

Ana left her computer on a train. She says "close everything", and the next click on that computer is refused, whichever server
answers it. The one exception is a fault, in S-034.4.

A **sign-in** is one place where a person is signed in, such as a browser. The example is the app of S-033: Ana is a member of Acme
and Birch, and Olga owns Acme.

How people sign in is in S-033.

## Stories

### S-034.1: See and close my sign-ins

As a user, I can see where I am signed in and close it, so that a lost computer is no danger.

Acceptance criteria:

- Given Ana is signed in at three places, when she opens the list, then she sees for each the browser as plain text, when she signed in and when
  it was last used, and which one she is using, but no secret
- Given she closes one, when the next request from there arrives at any server, then it fails with `auth.required`, and the others work
- Given she closes all, when any request with one of them arrives, then it fails with `auth.required`. She can keep the one that she is
  using. The answer names her tokens and agents that still work, because closing sign-ins does not end them
- Given a page that stays connected, when its sign-in is closed, then it gets nothing more after 30 seconds at most
- Given Ana sends the ID of a sign-in of Ben, when she tries to close it, then the answer equals the one for an ID that nobody has
- Given somebody at her open browser changes the password, the address, or a way to sign in or to prove who she is, or adds one, when the
  last proof is older than 10 minutes, then it fails with `auth.step_up_required`, in every profile. The person has to prove it with
  something that was set up before. S-034.3 says how the very first second proof is set up
- Given such a change was made, when it is saved, then all her other sign-ins are closed, and every address she had gets a notice
- Given a token, or an agent of hers, when it lists or closes sign-ins, then it fails with `access.person_only`
- Given Ana signs out, when the next request from there arrives, then it fails with `auth.required`, and her other sign-ins work. Signing out where
  nobody is signed in succeeds and changes nothing
- Given a browser in which somebody is signed in, when somebody signs in there, then a new sign-in begins with a new secret, and the
  earlier one of this browser ends

### S-034.2: Close them for somebody else

As a member who manages Acme, I can shut somebody out of Acme at once, so that a call from the train is enough.

Acceptance criteria:

- Given Ana calls, when Olga ends her sign-ins for Acme, then the next request from each of them to Acme fails with `auth.required`, until
  Ana proves again who she is. A sign-in that is still open for Birch, or a page that still knows her, is not enough. Birch is not
  affected, and Olga does not learn of it
- Given Ana has tokens and agents for Acme, when Olga ends her sign-ins, then the answer names them, and Olga can stop them in the same step.
  Otherwise they work on
- Given Olga suspends Ana, when Ana's next request to Acme arrives, then the answer is the one for a workspace that
  she may not see, also after a new sign-in, except for what is open to everybody (S-091.1). When Olga lets her in again, Ana first proves
  again who she is
- Given a role was taken from Ana, when her next request arrives, then the role no longer counts (S-042), and she stays signed in
- Given a member without the right to manage members, or one with it, for somebody who holds more than they do (S-042), when they try any of this,
  then it fails with `access.denied`
- Given any of this was done, when Olga reads the history, then it says who did it, to whom and when

### S-034.3: Choose how long people stay in

As an app developer, I can choose the time for each realm, so that salaries are safe and customers not bothered.

Acceptance criteria:

- Given a realm with the profile in the first column, when the time in the table has passed, then the next request fails with
  `auth.required`

  | Profile | After signing in | Without use | Second proof |
  | ------- | ---------------- | ----------- | ------------ |
  | `basic` | 30 days          | no limit    | optional     |
  | `staff` | 24 hours         | 1 hour      | required     |
  | `high`  | 12 hours         | 15 minutes  | required     |

- Given a realm that requires a second proof, and Ana has none, for example because the realm was `basic` until today, when she signs in with
  her password, then she is not let in yet. She gets a link by mail, and sets up the second proof with it. The rules for links in S-033 hold for it, so once
  she has a second proof, no such link works any more. The password alone is
  not enough for that
- Given such a realm, when Ana comes in through a company service (S-045), then this counts as both proofs only if the service states for this
  sign-in that it checked a second one. Otherwise the app asks for her own, and if she has none, she sets it up as above
- Given the profile of a realm changes to one that requires a second proof, when somebody who signed in without one sends the next
  request, then it fails with `auth.required`
- Given somebody new signs up in such a realm, when they open the link of S-033, then they set up both in one step, and have no account before
- Given a realm without a profile, when the app starts, then it fails with `app.invalid_config`, which names the realm
- Given a shorter time than that of the profile, when I set it, then it counts, also for those who are signed in. A longer one fails
  with `app.invalid_config`
- Given an action that asks for a second proof within the last 10 minutes, when Ana's is older, then it fails with
  `auth.step_up_required`, which names the accepted ways. After it, the same request works
- Given a code of her authenticator app that counted once, for signing in, for such a proof or for a yes (S-036), when it is used again for
  any of the three, then it counts as a wrong one. If two use it at the same moment, it counts for one

### S-034.4: Be slower, never wrong

As an app developer, I can trust that what is kept to save time never decides wrongly, so that a fault lets nobody in.

Acceptance criteria:

- Given all that was kept to save time is lost, when requests arrive, then they get the same answers as before
- Given Ana and Ben ask for the same address one after the other, when the answers were kept, then each gets their own
- Given the place where sign-ins are stored cannot be reached, when a request arrives whose sign-in this server checked less than 15
  minutes ago, then it works. Any other fails with `system.busy`, and is never treated as a person without a sign-in
- Given that same fault, when the realm is `high`, or the request changes roles, makes a token or needs a second proof, then it fails
  with `system.busy`
- Given a sign-in was closed before the fault, when its request arrives at a server that has heard of it, then it is refused. After the fault,
  every server refuses it

## Limits

- **The secret** of a sign-in never stands in an error, a list or a log.
- **The time after signing in** does not begin again when a sign-in is used.
- **Closing** counts from the next request. One that is already running may end.
- **A passkey** is both proofs in one.
- **Until a second proof is set up,** whoever can read her mail can choose a new password, and then set up the proof too. Afterwards the mail
  alone is not enough any more.
- **During such a fault,** a server that has not heard of a closed sign-in may accept it, for at most 15 minutes since its last check.
  Suspending a member works at once even then.

## Both databases

The answers are the same.

## Not included

- How people sign in (S-033), and programs that act without a person.
- Drafts that were not saved when a sign-in ended.

## Open questions

None.

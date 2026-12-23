# S-095: Sign in with an account from elsewhere

Status: accepted

Decisions used: IDN-01, IDN-02, IDN-03 (Agreed); IDN-09, TRU-01 (Recommended)

## Purpose

Ana wants to book a tent. She has an account at Google and does not want one more password. Tom, who builds the shop, does not want to
build this himself: a small mistake would let a stranger into her account.

A **service** is a company at which people have an account of their own, such as Google or GitHub. Each person decides for themselves to
use it. That is another thing than S-045, where a company decides for its staff.

What S-033 and S-034 say about signing in holds here too. This spec says what is different.

## Stories

### S-095.1: Come in without a password

As a user, I can sign in with my account at a service, so that I need no new password.

Acceptance criteria:

- Given a realm that requires no second proof, and Ana has no account here, and Google says that it checked her address, when she comes in
  through Google, then she has an account with
  this address and is signed in. The address counts as proven, and she gets no mail with a link
- Given a realm that requires one, when somebody new comes in through Google, then there is no account yet and they are not let in. They get
  a link at the address, and only with it do they have an account and set up their second proof. Google's word alone is not enough for that
- Given she comes in the next time, when Google names the same account there, then she is in the same account here, also if her address at
  Google is another one by now. Her address here does not change
- Given the service names no address, or does not say that it checked it, when somebody new comes in, then they first prove an address
  through a mail, as in S-033.2. Until then there is no account, and nobody hears whether the address has one
- Given people may not register themselves (S-033.4), when somebody new comes in through a service, then it fails with `access.denied`. Whoever
  has connected it before gets in
- Given Ana stops at the service, or it refuses her, when she comes back, then it fails with `auth.failed`, and nothing was made
- Given two answers of the service for a new Ana arrive at the same moment, when both are done, then there is one account

### S-095.2: End up in my account, and nobody else

As a user, I can trust that only I get into my account, so that a second door does not make it weaker.

Acceptance criteria:

- Given an account here has Ana's address, whatever its ways in are, when somebody first comes in through Google with this address, then
  they are not let in. First they sign in to that account in a way that it already has, in the same browser. Then Google is connected,
  and next time it is enough. The word of a service alone never opens an account that is there already
- Given Ana came in through GitHub and has no password, when Eve comes in through Google with an account that once had Ana's address
  checked, then Eve reads only that she has to sign in as before. She does not learn that it was
  GitHub, and gets no further
- Given somebody at the service has an address that differs from Ana's in an accent, when they come in, then they never reach her account
- Given somebody else got an account here with Ana's address through a service, when Ana chooses a new password through her mail, then every
  service is taken away from this account, and all sign-ins end. Only what she connects from then on counts
- Given an answer of the service that was made up, changed, meant for another app, used before, older than 10 minutes, or begun in another
  browser, when it arrives, then it fails with `auth.failed`, and nobody is signed in
- Given a request that names a page to go to afterwards, when it is not a page of this app, then it fails with `input.invalid` before
  anybody is sent to the service
- Given Ana was suspended in Acme, when she comes in through a service, then she stays suspended there
- Given a realm that requires a second proof, or Ana set one up where it is optional, when she comes in through a service, then the app asks
  for her own second proof, whatever the service says about one. If she has none where it is required, for example because the realm changed,
  she is not let in, and sets it up with a link to her address here (S-034.3)
- Given somebody who has only come in through a service, when they set up a second proof or a passkey, then they first open a link to
  their address here. So nothing that Eve could add stays when Ana takes the account back

### S-095.3: Choose my ways in

As a user, I can add a service and take it away, so that I am never locked out and never bound to it.

Acceptance criteria:

- Given Ana is signed in, when she opens the list of her ways in, then she sees each service, the address there, and when it was connected
- Given she adds or takes away a service, when her last proof is older than 10 minutes, then it fails with `auth.step_up_required` (S-034.1).
  Coming in through a service is no such proof. If she has no other, she gets a link to her address here
- Given her account at Google is connected to another account here, when she connects it, then it fails with `auth.already_connected`, and
  she does not learn to which one
- Given one way in is left, when she takes it away, then it fails with `auth.no_other_way`. A service that is
  turned off does not count as a way
- Given Google cannot be reached, when she tries it, then it fails with `auth.provider_not_ready` within 10 seconds. Every other way works
- Given she lost her account at Google, when she asks for a new password with her address here, then she gets in as in S-033.2

### S-095.4: Turn on what my users want

As an app developer, I can turn on a service by its name, so that I build none of it.

Acceptance criteria:

- Given I named no service, when somebody asks for one, then the answer is that for an address that does not exist
- Given I turned on a service for the realm `customers`, when somebody tries it for `staff`, then the answer is the same
- Given I turned it on and its secret is missing, when the app starts, then it fails with `settings.missing`, which names the setting. The
  secret never stands in an error, a log or the state
- Given I turn a service off, when Ana comes back, then her sign-ins go on until they end, and she can no longer come in this way. With a new
  password through her mail she gets in. If I turn it on again, it is connected as before
- Given Ana signs in, when I look at what the app asked the service for, then it is who she is, her address and her name. The app keeps
  nothing with which it could ask for more later

## Limits

- **In production** it opens together with the other ways to sign in (S-033, "Limits").
- **A new account through a service** counts as a sign-up, and a failure counts as one, for the limits of a network address (S-033.2).
- **Whoever takes over Ana's account at a service** gets in here too. A second proof of her own stops that.
- **10 minutes, 10 seconds and 200 characters** are starting values, set here.
- **"Checked" is the word of the service,** and may be years old. That is as strong as an address that we checked ourselves years ago.
- **It says nothing about today.** Whoever left a company may still have an account at a service with its address. So letting in everybody
  with an address of one company can never rest on this.
- **A name or an address from a service** is text from outside: at most 200 characters are kept of a name, in one line.
- **Which services:** Google and GitHub come first. The test runs against a service of our own, in the tests. That it works with the real two is
  tried before the first release that has it.

## Both databases

The answers are the same.

## Not included

- The accounts of a company (S-045), and taking somebody's roles from a service.
- Reading mail, code or contacts at a service.
- Signing in to other products with an account of ours.
- Joining two accounts here that both have records.
- The screens.

## Open questions

None.

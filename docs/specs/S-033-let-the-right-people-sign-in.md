# S-033: Let the right people sign in

Status: accepted

Decisions used: IDN-01, IDN-02, IDN-03 (Agreed); IDN-08, IDN-09, IDN-15 (Recommended)

**One part waits:** what rests on signing in through a company (S-045), because its test failed (Q-IDN-2). Nobody builds that part before. The rest does
not depend on it.

## Purpose

The staff of a company and its customers sign in, each in their own way. Neither is ever taken for the
other, and the app developer builds none of it.

A **realm** is one group of users with its own ways to sign in. A **surface** is a part of the app, such as the admin or the API, that
accepts certain realms. The example is an app with the realms `staff` and `customers`, and the workspace Acme.

The rules for a provider are in S-010, and those for a workspace in S-024.

## Stories

### S-033.1: Decide who uses which door

As an app developer, I can give each group of people its own way in, so that a customer is never taken for an employee.

Acceptance criteria:

- Given `staff` and `customers`, when the admin accepts `staff` only and a signed-in customer opens it, then it fails with `auth.required`
- Given one realm for everybody, when staff and customers sign in, then both use the same door
- Given an account in each realm with the same email address, when one signs in, then they get only their own account,
  and do not learn of the other
- Given a sign-in to `customers`, when it is copied or renamed for `staff`, then it fails with `auth.required`
- Given a surface that names a realm which does not exist, when the app starts, then it fails with `app.invalid_config`, which names both

### S-033.2: Sign in without giving anything away

As a user, I can sign up, sign in, and choose a new password when I forgot mine, so that nobody else gets in as me.

Acceptance criteria:

- Given a wrong password, or an address without an account, when somebody tries, then both give the same `auth.failed`. Asking for
  a new password, and signing up, give one answer for an address with and without an account too: look into your mail. Only the
  mail says more
- Given I sign up, when I do so, then I give my address and nothing else. A link comes by mail, and whoever opens it chooses the password or
  another way to sign in. Where a second proof is required, it is
  set up in the same step (S-034). Only then there is an account, and I am in. Opening the link alone changes nothing
- Given Ben signed up with his own address and passes the link on to me, when I open it, then I see for which address the account is,
  before I can choose anything. The same holds for a link for a new password
- Given Ben is signed in and changes his address to one that has an account already, when he does so, then the answer is the same as for any
  other: look into the mail there. That mail tells its owner that somebody tried, and holds no link. Nothing changes for either account
- Given Ben is signed in and changes his address to mine, and I have no account, when I open the link in my mail, then nothing changes: it works
  only in a browser that is signed in to the account that asked. There it shows the account and the new address, and counts once that person
  confirms. Everybody else reads only that somebody wants to use this address, not who
- Given five mails with a link of one kind went to one address within an hour, when somebody asks for another of this kind, then the answer is
  the same, no mail is sent, and the last link stays good. Each kind has its own count: a new password, signing up, a changed
  address. For a changed address, the account that asks is counted, whatever addresses it names, so nobody uses up the mails of another
- Given somebody signs up with my address, or changes theirs to it, and I have an account, when the mail comes, then it says so and holds no
  link. Such a mail comes once an hour at most, and never counts against the mails that I ask for myself
- Given Ben signed up with my address, when he tries to sign in with any password, then it fails with `auth.failed`, as for an address
  without an account. When I open the link and choose a password, then mine is the only one, and Ben is signed in nowhere
- Given a new password that is too short, or on the list of common ones, when it is sent, then it fails with `input.invalid`,
  which says why and does not repeat it. At least 15 characters are needed, or 8 where a second proof is required (S-034)
- Given ten failures for one account within 15 minutes, when somebody tries again with a password, then it
  fails with `limit.exceeded` until fewer than ten lie within the last 15 minutes. The same happens for an address without an
  account. Every other way in, such as a passkey, still works for its owner
- Given somebody else keeps failing on my account, when I sign in with the right password from a browser in which I was signed in before,
  then I get in: such a browser has a count of its own. When I choose a new password through my mail, then I am in at once, and from then
  on only that browser counts as one of mine. Another one does so again once I signed in there with the new password. Otherwise somebody
  who knew the old one could guess the new one from many browsers
- Given 100 failures from one network address within 15 minutes, for whichever accounts, when another try comes from there, then it fails
  with `limit.exceeded`. The same holds for the sixth sign-up from there within an hour. An app can change both numbers
- Given any link from a mail of this spec or of S-034, when it is used a second time, after a newer one of its kind was sent (for a changed
  address: for the same account), after its end, or
  when what it is for was done another way, then it fails with `auth.failed`. A link for signing up ends after 7 days, every other after an
  hour
- Given I forgot my password, when I prove that the address is mine, then I choose a new one, am signed out everywhere, and get a notice.
  A second proof that I had set up is still asked for
- Given two sign-ups with one address at the same moment, when both are done, then only one of the two links works, and there is one
  account at most
- Given I sign in another way with the same address, when I have not signed in to both, then they are never joined. That both
  addresses are proven is not enough. For an account at Google or GitHub, S-095.2 says more
- Given a page of another website, when it sends one of these requests with my browser, then it fails with `auth.cross_site`, and I am not signed in
  as somebody else

### S-033.3: Replace the part that does it

As an app developer, I can change the maker of this part, so that my app depends on nobody.

Acceptance criteria:

- Given the two providers that come with the framework, when the same tests run against both, then both pass (S-010)
- Given I change the provider and carry the accounts over, when a member signs in, then they have the same roles and content as before
- Given passwords that the new provider cannot read, when I plan the change, then I hear for how many people that is, and
  they have to choose a new one

### S-033.4: Being in is not a right

As an app developer, I can trust that signing in opens nothing, so that a new account is harmless.

Acceptance criteria:

- Given a user of `staff` who is no member of Acme, when they ask for anything in Acme, then the answer is the one for a workspace that
  they may not see (S-024), except for what is open to everybody (S-091.1)
- Given a plugin that is not the provider which the app chose, when it wants to sign somebody in, or to read a password or the secret of a sign-in, then it finds no way to do so
- Given a new member without a role, when they read or change a record, then it fails with `access.denied`
- Given I did not turn on that people register themselves, when somebody tries, then it fails with `access.denied`, whatever address they give
- Given a plugin that can be the provider is installed, when the app does not name it as its choice, then the app does not start: it fails with
  `plugin.not_chosen`

## Limits

- **Only in development at first.** Nobody but the developer reaches signing in until failures and mails are counted, real mail is sent, and the list of
  common passwords is there (all in S-033.2). In production its addresses do not exist before.
- **A password, a link or a proof** is never stored in readable form, and never stands in an error or a log. The text of an error from
  another company's service is not passed on.
- **Two addresses are the same** if they differ only in capitals. An accent makes another address, and one is never taken for the other. As long as the
  framework cannot send mail to an address with such letters, signing up with it fails with `input.invalid`.
- **The time** that an answer takes does not tell either whether an address has an account.
- **A password** has at most 512 characters, where an emoji can count as two or more. A longer new one fails with `input.invalid`, and signing in with a longer one with `auth.failed`.
- **An address** counts for an account only when it was proven, through a mail, by the service of a company for its own addresses (S-045), or by a service that says it checked it (S-095.1). That holds also when somebody changes theirs. Until then the old one
  counts. A sign-up that nobody completed is forgotten after 7 days.
- **The limit for a network address** also stops the other people behind it, such as a whole office, except in browsers in which they were
  signed in before. An app for offices should raise the number.

## Both databases

The answers are the same.

## Not included

- How long somebody stays signed in, and where (S-034). What members may do (S-025, S-042).
- The accounts of a company (S-045), and those that people have at Google or GitHub (S-095). Getting back in after losing a second proof.
- Programs and assistants that act for a person, inviting people, and the screens.
- Refusing passwords that are known from leaks. The list has common ones that we wrote ourselves, and leaked ones can be added later without a change to an app.

## Open questions

None.

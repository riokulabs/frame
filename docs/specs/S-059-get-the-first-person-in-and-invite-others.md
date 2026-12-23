# S-059: Get the first person in, and invite others

Status: accepted

Decisions used: IDN-01, IDN-02, IDN-03, IDN-09, TRU-12, BEH-02, AUT-03, CON-16

## Purpose

A new app is running, and nobody has an account. Olga has to get in first, and then bring in Ana and Ben. For all of this the app sends
mail that opens doors, so nobody in between may read it.

An **invitation** lets one address become a member of one workspace, with the roles that it names. The **operator** runs the app and has
access to its server. Ben is an administrator: he may manage members, and his own rights are as in S-042.

Signing up, signing in and choosing a password have their own spec. Its rules for a link in a mail hold here too.

## Stories

### S-059.1: Let the first person in

As an operator, I can let one named person in, so that a new app is never open to whoever comes first.

Acceptance criteria:

- Given a new app without an owner, when I name Olga's address with a command on the server, then I get a link, shown once and only in
  answer to that command. It works once, for one hour, also when no mail can be sent
- Given Olga opens it, when she has chosen her way to sign in, then she is an owner of the one workspace. Where more workspaces are
  allowed, she becomes a member of the system workspace instead (S-028.3)
- Given nobody has proven yet that the address is hers, when anybody asks for a new password for it, then no way in is sent there: I may
  have mistyped it. It counts once she opened a link in a mail to it, while signed in
- Given the link was lost, when I ask for another, then the older one no longer works
- Given the workspace has an owner, when I ask for such a link, then it fails with `access.owner_exists`, and changes nothing
- Given a new app, when a stranger opens it before Olga, then they find no way to become its owner
- Given a new workspace is created with a first owner (S-028.2), when it is ready, then that person gets an invitation as in S-059.2.
  Until they accept, whoever may create workspaces can name another person, under the same rules. Then the first invitation no longer
  counts

### S-059.2: Invite somebody

As an administrator, I can invite a person by their address, so that they choose their own way in.

Acceptance criteria:

- Given Ben invites Ana's address with the role `agent`, when it is saved, then she gets a mail with a link. She is no member and has no
  right yet
- Given Ana opens the link, when she looks at it, then she sees Acme's name, who invites her and for which address, before she does
  anything. Opening it changes nothing
- Given she has no account, when she accepts, then she chooses her way to sign in, has an account with this address, and is a member
  with the role `agent`
- Given she has an account, when she accepts, then she first signs in to the account with this address. With any other account it fails
  with `auth.failed`
- Given Ben invites any address, when he gets the answer, then it does not say whether that person has an account or is a member
  elsewhere, and it never holds the link
- Given an address of a member of Acme, also a suspended one, when Ben invites it, then it fails with `access.already_member`, and
  nothing changes. An invitation never ends a suspension
- Given somebody was removed from Acme, when they are invited and accept with the same account, then they are the same member as before
  in all old records, with only the roles of the invitation. With another account, also one with the same address, they are a new member
- Given two people open the same link at the same moment, when both accept, then there is one member

### S-059.3: Give no more than I have

As an owner, I can let others invite, so that nobody brings in somebody more powerful than themselves.

Acceptance criteria:

- Given Ben names a role that holds more than he does, when he invites, then it fails with `access.not_held` (S-042.1)
- Given Ben lost a right that the roles need, was suspended or left, when Ana accepts his invitation, then it fails with `auth.failed`,
  and she is no member. The same holds if the role got more rights since, and he does not have them
- Given a member without the right to manage members, when they invite, look at invitations or take one back, then it fails with
  `access.denied`
- Given an agent, a token or an account for a service, when it invites, then it fails with `access.person_only`, whatever its person may do
- Given Ben last proved who he is more than 10 minutes ago, when he invites, then it fails with `auth.step_up_required`: somebody else
  may sit at his open browser

### S-059.4: See who has not come yet

As an administrator, I can see each open invitation, so that nobody waits for a mail that never came.

Acceptance criteria:

- Given open invitations, when Ben looks, then he sees for each the address, the roles, who invited, when it ends, and whether the mail
  was handed over, is still being tried, or was refused. He does not see the link
- Given Ben takes one back, when Ana opens the link a moment later, then it fails with `auth.failed`
- Given Ben invites the same address again, when it is saved, then only the new invitation counts, with its roles
- Given 7 days have passed, when Ana opens the link, then it fails with `auth.failed`
- Given any of this was done, when Olga, or anybody else who may manage members (S-042.1), reads the history, then it says who invited whom, with which roles, who took it back, and when
  it was accepted

### S-059.5: Send mail that can be trusted

As an operator, I can rely on the mail that opens doors, so that it arrives, and nobody else can use it.

Acceptance criteria:

- Given the mail server is down, when Ben invites Ana, then the invitation is saved, and the mail follows when the server is back. After
  48 hours without success it counts as refused
- Given the way to the mail server is not encrypted, or the server cannot prove that it is the one that I named, when a mail with such a
  link is due, then it is not sent, and nothing of it goes out. It counts as still being tried, and the log and the test mail say why.
  No setting allows it. Only a mail server on the same computer needs no encryption
- Given a mail was sent twice because of a failure, when Ana opens either, then both have the same link
- Given Acme sends its own mail through its own account (S-046), when a mail with such a link is for anybody, then it goes through the
  operator's account, and Acme cannot read it
- Given a request that claims another address for the app, when a mail is made because of it, then its link has the address that the
  operator set
- Given a workspace or a person whose name holds a web address or a line break, when the mail is made, then the name is plain text in
  one line and no link. The person who invites cannot add a text of their own
- Given such a mail, when anyone looks at the log, the jobs, the state or an error, then the link is not there
- Given no mail account is set, when Ben invites, then it fails with `settings.not_set_up`, as in S-048.2, and nothing is saved. An app in development (S-057)
  can show the mail in the window where it was started, instead of sending it
- Given I want to know whether mail works, when I send a test mail to an address with a command on the server, then I hear that it was
  handed over, or why not, without the password of the account

## Limits

- **7 days, one hour and 48 hours** are from the design plan.
- **At most 100 open invitations** for a workspace, 200 mails with an invitation from it within 24 hours, also for those that were taken
  back, and 5 of them to one address within an hour. More fail with `limit.exceeded`. Only the mails of the own workspace count, so no
  other one can use them up. An app can change these starting values.
- **A command on the server** needs access to the files and settings of the app. A request over the network gets no more for coming from
  the same computer: behind a proxy, that is true of every stranger.
- **Handed over is not read.** The app knows only what the mail server says.
- **Whoever reads a mailbox can use its links.** The app cannot tell them from the owner.
- **If several errors apply to an invitation,** the order is `access.person_only`, `access.denied`, `auth.step_up_required`, `input.invalid`,
  `access.not_held`, `access.already_member`, `settings.not_set_up`, `limit.exceeded`. So whoever may not invite never learns who is a member.
- An invitation names the group of users that the workspace accepts (IDN-01).

## Both databases

No difference.

## Not included

- People who join by themselves, without being named by anybody: they have a spec of their own.
- Lists of thousands, and members from the directory of a company.
- Getting back in when the only owner lost every way in.
- Other mail of an app, answers to mails, and the look of the mail.
- Screens. The first release has the command line and the API.

## Open questions

None.

# S-067: An address of its own for an app

Status: accepted

Decisions used: BEH-01, CON-01, AUT-03, BEH-19, CON-16 (Agreed); CON-07, IDN-11, TRU-01 (Recommended)

## Purpose

A service that watches websites tells the help desk of Acme that one is down. It sends its own form, to an address that it was given, and signs it in its own way. REST
(S-043) cannot take that: there, the sender follows our form. Today only a plugin could.

An **own address** belongs to the app and names one action. Code of the app turns what came into the input of this action, and does nothing else. So access, history
and limits hold as for every other way in.

In the examples, Watch is that service. `POST /from/watch` runs `ticket.create` for the message "down", and nothing for "up again". `POST /from/form` takes the
form of an old program of Ana, who sends her token with it. Ben is an administrator of Acme, and Birch is another workspace. The **account** is one for a service (S-042).

## Stories

### S-067.1: Take what another program sends

As an app developer, I can give my app an address for a form that is not ours, so that I need no plugin for it.

Acceptance criteria:

- Given `/from/form`, when Ana's program sends its form with her token, then there is a ticket, and its history names Ana, as if she had used REST
- Given Ana may not create tickets, or the input does not fit the action, when it is sent, then the code of the error is the one that REST gives, and nothing is saved
- Given nobody is signed in, when something is sent there, then it fails with `auth.required`, and no code of the app runs
- Given the code for an address tries to read or change a record, or to run another action, when it runs, then it has no way to do so
- Given that code says that there is nothing to do, when "up again" comes, then no action runs, and the answer is a success, with a short text if the code gives one
- Given the action succeeds, when the answer comes, then it is a success with the output of the action
- Given that code throws an error or does not end, when it runs, then the answer is `system.unexpected`, nothing is saved, and other requests go on. Neither the answer nor
  the log holds anything of what was sent
- Given a page of another website uses Ben's sign-in, when it sends something there, then it fails with `auth.cross_site`
- Given another method than `POST`, when it is used, then it fails with `request.wrong_method`

### S-067.2: Know that it really comes from them

As an administrator, I can connect a service that has no token of ours, so that nobody else can open tickets in its name.

Acceptance criteria:

- Given `/from/watch` is meant for signed messages, when Ben connects it for Acme with an account and a secret, then a message that is signed with it runs the
  action with the rights of this account, and the history names the account
- Given a message without a signature, with a wrong one, changed by one byte, or signed more than 5 minutes ago where the form has a time, when it comes, then it fails with
  `auth.required`, and no code of the app has seen it. The answer is the same for each reason, for a workspace that did not connect it, and for one that does not exist
- Given a sign-in or a token, when it is sent to such an address without a right signature, then it counts for nothing
- Given a message that was signed for Acme, when somebody sends it to the address of Birch, then it fails in the same way
- Given the account may do more than Ben, when he connects it, then it fails with `access.not_held`. An agent, a token or an account for a service that tries gets
  `access.person_only`. Without the right to connect, it is `access.denied`, and if he proved who he is more than 10 minutes ago, `auth.step_up_required`
- Given the app makes the secret, when it is shown, then that happens once. Given the service made it, when Ben has typed it in, then nobody can read it again
- Given Ben replaces the secret, when he says nothing else, then both work for 24 hours. If he says that it leaked, the old one ends at once
- Given the account loses its role or is suspended, when the next message comes, then no ticket is made

### S-067.3: Get one ticket for one message

As a member, I can rely on it that a repeated message does nothing twice, so that I do not work on the same thing twice.

Acceptance criteria:

- Given the answer to a message got lost, when Watch sends it again within 24 hours, then there is one ticket, and Watch gets the first answer. The same holds if both arrive at once,
  but the second may get `request.in_progress`
- Given the first try saved nothing, when it is repeated, then it runs
- Given the code finds no ID in what is signed, when a message comes, then it fails with `input.invalid`, and no action runs. An ID beside it does not count, because anybody could
  change it. The app developer can say instead that the whole message is its own ID

### S-067.4: See which ways in there are

As an app developer, I can see every address of my app in one list, so that no way in is forgotten.

Acceptance criteria:

- Given an app with both addresses, when I check it, then a list names each with its action, and whether it takes a sign-in or token, or a signature
- Given an address that a plugin has too, that begins with one of a plugin or the other way round, or that belongs to the framework, when I check the app, then it fails with
  `app.address_taken`, which names both. That also comes for two of my own
- Given an address names an action that does not exist, or one for the system workspace only, or has a part that is not allowed, when I check the app, then it fails with
  `app.invalid_address`, which names the place

## Limits

- **Two kinds of signature:** that of Standard Webhooks, and HMAC-SHA256 over the whole message in a header that the app developer names. The app developer cannot write a check of their own: a small
  mistake there opens the door, and nobody notices.
- **After 24 hours** the same message runs again, also if a stranger kept a copy of it and its form has no time. Whoever needs longer keeps the ID in a unique field.
- **A secret that is typed in** has at least 16 characters, or it is `input.invalid`. This is a proposal.
- **An action has 5 seconds,** and the sender waits for it.
- **Size of a message:** as for REST (S-043).
- **At most** 50 own addresses in an app. This is a proposal.
- **With many workspaces,** each has its own address, as for REST (S-024.3).
- **If several errors apply** when connecting: `access.person_only`, `access.denied`, `auth.step_up_required`, `input.invalid`, `access.not_held`.
- **Trying without a signature costs little,** since nothing is read but the message and the secret. How many tries are allowed is for S-056.

## Both databases

No difference.

## Not included

- `GET`, pages, files, and an answer in a form of its own. Reading works over REST.
- More than one action for a message. An action of the app can call others, and then all of it happens or nothing.
- Answering first and working later: that rests on jobs (S-035).
- Signatures of other kinds, such as one with a public key, or one that only a single service has.
- Keeping messages to look at them or play them again (CON-13), and calling other programs (S-060).
- An own address in the description of S-043.1: its form belongs to somebody else.

## Open questions

None.

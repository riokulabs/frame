# S-060: Tell another program that something happened

Status: accepted

Decisions used: BEH-02, DAT-13, AUT-03, CON-16 (Agreed); CON-08, CON-09, CON-10, CON-11 (Recommended)

**One part waits for a test:** how soon an event can be read (Q-CON-7). Nobody promises the time in S-060.1 before.

## Purpose

A ticket is closed, and the warehouse of Acme has to send a part. Its program needs to hear of it, once, and only of what it may know.

An **event** says that something happened to a record. The **feed** is the ordered list of a workspace's events. A **mark** is a place in it, and another thing than the mark of a page (S-050). A
**call** is a message with one event that the app sends to a **receiver**, an address that a workspace has set up.

In the examples, Sync is the program of the warehouse. It has an account for a service (S-042) that may read the Red tickets. Ben is an
administrator of Acme. S-022 says which events there are, and S-035 how work is done later.

## Stories

### S-060.1: Ask what is new

As an app developer, I can let my program ask for all that is new, so that it misses nothing, even after a night.

Acceptance criteria:

- Given a mark, when Sync asks for what came after it, then it gets the events that it may see, in order, and a new mark. If nothing is new, the list is
  empty, and there is a mark all the same
- Given 1,000 actions save at the same moment, some of them slowly, when Sync goes on from mark to mark, then it gets each event exactly
  once, and none appears later before a mark that it already had
- Given one ticket changed three times, when Sync reads the feed, then the events come in the order of its versions
- Given Sync gets a mark first and then loads all tickets, when it goes on from that mark, then nothing is missing that happened meanwhile
- Given an action was saved, when a second has passed, then 95 of 100 of its events can be read
- Given a mark is older than what is kept, when it is sent, then it fails with `feed.expired`. After a workspace was brought back from a backup,
  every mark from before fails with `feed.restarted`. Both say that Sync has to load its records again
- Given a mark that was changed, or that belongs to another workspace, when it is sent, then it fails with `feed.mark_invalid`
- Given Sync asks only for `ticket.closed`, by the name that goes out, when it gets the list, then it holds only these, and the tickets that are gone for it
  (S-060.2). A name that does not exist fails with `input.invalid`

### S-060.2: Get only what one may know

As a member, I can trust that no other program hears of my confidential tickets, so that a new receiver is no leak.

Acceptance criteria:

- Given any event, when Sync gets it, then it holds its ID, name, time, record, version and the names of the changed fields that Sync may read. It never holds a
  value, a title or who did it
- Given a Blue ticket is closed, when Sync asks, then the event is not there, and neither the mark nor the list tells that one is missing
- Given only fields changed that Sync may not read, when it asks, then there is no `ticket.updated` for it
- Given an event with a name of its own, such as `ticket.closed`, when Sync may not read everything that its action may change (S-022), also through actions
  that it calls, then Sync does not get it, whatever changed this time: the name could tell what a hidden field holds. If it may read one of the
  fields that did change, it gets `ticket.updated` with that one
- Given a Red ticket becomes Blue, or is deleted, when Sync asks, then it gets one entry that this ID is gone, and nothing else, also no earlier event of it. Only after a merge the entry can say more (S-068.3).
  If it could not have read the ticket as it was before, there is no entry
- Given a Blue ticket becomes Red, when Sync asks, then it gets `ticket.updated` like any other change
- Given Sync lost a right after an event and before it asks, or before the call goes out, when that happens, then today's rights count, and also
  decide what it could have read before
- Given Sync itself changed the ticket, when it gets the event, then this says so. For every other change it says only that it was somebody else

### S-060.3: Be called

As an administrator, I can have a program called when something happens, so that it need not ask all the time.

Acceptance criteria:

- Given Ben has the right to receivers, when he sets one up with an address, names of events and an account for a service, then it is called for each such
  event from now on that this account may see. Without the right, it fails with `access.denied`
- Given the account may do more than Ben, when he sets up or changes a receiver with it, then it fails with `access.not_held`. An agent, a token or an account for a service
  that tries gets `access.person_only`
- Given Ben last proved who he is more than 10 minutes ago, when he sets up a receiver, or changes its address or secret, then it fails with
  `auth.step_up_required`
- Given he takes an event that the account can never get, because it may not read all that the action may change, when he saves, then he hears which one
- Given Ben is suspended or leaves, when that happens, then his receivers go on, and are marked "secret known to somebody who left" until the secret is replaced
- Given an address inside a network, or one that leads there later, when it is saved or called, then it fails with `address.not_allowed`, and nothing is
  sent. The rules are those of S-048.2. Only encrypted addresses are allowed, unless the operator allows another by name
- Given a receiver was set up, when its secret is shown, then that happens once. Each call is signed with it, together with its time and ID, so that Sync can
  tell a false, a changed and an old one
- Given Ben replaces the secret, when he says nothing else, then for 24 hours each call is signed with both. If he says that it leaked, the
  old one ends at once
- Given an action fails, or was only a dry run, when it ends, then nobody is called
- Given Ben tries out a receiver, when at most 15 seconds have passed, then he hears that it worked, or: address not allowed, no connection,
  or the number of the answer. No text of the other side is shown. After 10 tries in an hour, Acme gets `limit.exceeded` until the hour is over. Tries of
  S-048.2 do not count here

### S-060.4: Lose nothing when the other side fails

As an administrator, I can see what did not arrive and send it again, so that a night without the warehouse costs nothing.

Acceptance criteria:

- Given the receiver answers with anything but success, points to another address, or takes longer than 15 seconds, when that happens, then the call is tried again with
  longer and longer waits, for up to 24 hours. Then it has failed
- Given it asks us to wait, when it names a time, then no call goes there before, and at most an hour is waited
- Given a call arrived and its answer got lost, when it is tried again, then it has the same ID
- Given one receiver is slow or gone, when others are called, then they are not later because of it. Nobody who saves a ticket notices
- Given nothing worked for 5 days, or the other side answers that it is gone for good, when that happens, then the receiver is turned off, and
  Ben sees when and why. Nothing is sent afterwards by itself: Sync reads the feed for what it missed
- Given failed calls of the last 30 days, when Ben looks, then he sees for each its time, tries and number of the answer, and the event's name and the
  record only if he could get that event himself (S-060.2). He can send one again, with the same ID, and the rights of the account count anew
- Given the account is suspended, when an event comes, then nobody is called, and the receiver shows `auth.principal_inactive`. When the account is back, nothing
  is sent afterwards: Sync reads the feed

## Limits

- **Which events come:** each change of a record gives exactly one of `created`, `updated`, `deleted` and `restored`. An event with a name of its own, such as
  `ticket.closed`, comes beside it, from the same action. Whoever takes both hears twice, with two IDs.
- **That an ID is gone** is no event and has no name of one, so no action can cause it. A receiver is called with it too, if it takes any event of that
  collection. For a ticket that stays deleted, it comes in place of `ticket.deleted`, so that nobody can tell deleted from hidden. Whoever waits
  for deletions has to listen for this.
- **Kept:** the feed for 30 days. An app can change that, up to the time for which entries of the history are kept.
- **A call may arrive twice, and calls come in no fixed order.** The version tells which one is newer. Whoever needs an order reads the feed.
- **A change of rights is no event.** Whoever gets or loses a role, or a ticket because another record changed, such as the team of its customer, hears of it
  only when the ticket itself changes. Until then a program keeps what it had, and should load its records again from time to time.
- **What the name of an event tells** about a field that its action reads and does not change is up to the app developer who chose it.
- **At most** 200 events in one answer, and 20 receivers for a workspace. Both are proposals. Asking counts like any request (S-056).
- **A migration** stands in the feed and causes no call (S-027).
- **A suspended workspace** calls nobody. What waits goes out when it is back, as far as the feed still has it, and that time does not count towards the 24 hours of
  tries or the 5 days. The feed ends as always meanwhile. If something that waited is gone, the receiver shows since when it may have missed something, and
  Sync has to load its records again. In a copy of a workspace, all receivers are turned off.
- **What the times tell:** whoever sees that an ID of an event is missing at a receiver cannot conclude anything: rights, tries and turning off look the same there.
- **If several errors apply,** the order is `access.person_only`, `access.denied`, `auth.step_up_required`, `input.invalid`, `access.not_held`, `address.not_allowed`.
- **Every name of an event** that goes out starts with the prefix of the app, such as `com.example.`. An app without one does not start, and the error says
  which setting is missing, with an example.
- **An address** can hold a secret in its path. So an error shows only its host, and only who may change receivers sees all of it. The log names the receiver by its ID, and nothing of the address: somebody typed it (S-057.4).

## Both databases

No difference. How many events a second each can order is measured by Q-CON-7.

## Not included

- Values in an event. The receiver reads the record, and its rights count then.
- Calls in a fixed order for each record (CON-10), and events of several workspaces in one feed.
- Pages that change by themselves, which come with First apps.
- What a plugin does after an event (S-035), and mails to people.
- Taking news from another program, and keeping two programs equal (CON-14).

## Open questions

None.

# S-025: One rule for every way to a record

Status: accepted

## Purpose

An app developer says once who may see and change what. The answer is the same in a list, a count, a search and a change. Where no
rule allows something, or a value is missing, the answer is no.

A **role** is a named set of grants. A **grant** allows an action, perhaps under a condition, and perhaps for some fields. A
**restriction** is a condition that everyone must meet. An **attribute** is a fact about the person, such as their teams.

The example is RFC 4. Ana is in team Red. Her role `agent` lets her read and change tickets of her teams, except `billingNotes`. Her
role `billing` lets her read all tickets and change only `billingNotes`, where a criterion says that she has it. Ticket B belongs
to team Blue.

Follows AUT-01, AUT-02, AUT-05, AUT-06, AUT-08, AUT-17, BEH-19, FND-20, CON-16 and RFC 4. S-042 says who may hand out roles.

## Stories

### S-025.1: Write a rule once

As an app developer, I write each rule once and hear about its mistakes before the app runs, so that no way to a record is forgotten.

Acceptance criteria:

- Given a new collection that no role names, when anyone but a system role reads or changes it, then it fails with `access.denied`
- Given a role names an action, field or attribute that does not exist, or a condition that the database cannot check, when the app
  is checked, then it fails with `access.invalid_rule`. One run reports all such mistakes, each with its role and place
- Given a role may read every `message`, but only some of the tickets that they belong to, when the app is checked, then it
  gives the warning `access.wide_child`, and names the role and both collections
- Given a role may create tickets, but not set a required field that has no default, when the app is checked, then it gives the
  warning `access.cannot_create`
- Given a hook of a plugin reads tickets, and the plugin's own role has no grant for it, when Ana's action starts the hook, then the
  read fails with `access.denied`, although Ana may read them

### S-025.2: Get the same answer everywhere

As a member, I can trust that a record hidden from others shows nowhere, so that I can write down what is confidential.

Acceptance criteria:

- Given 10 Red and 7 Blue tickets, when Ana lists, counts, searches, groups or exports them, or picks them for a bulk change, then each
  way gives the same 10
- Given ticket B, when Ana reads, changes, deletes or links to it by its ID, then the answer equals the one for an ID that nobody has
- Given a message of ticket B, when Ana lists messages, and her grant follows the ticket, then it is not there
- Given a Red ticket has a customer whom Ana may not see, when she reads the ticket, then the customer is marked as unavailable, as a
  deleted one would be. When she saves the ticket with that mark, the link stays
- Given Ana may read `billingNotes` on some tickets only, when she filters, sorts, searches or groups by it, then it fails with
  `access.field_not_readable`: the order alone would tell
- Given ticket B has the unique reference `X1`, when Ana saves `X1` on hers, then the error says that the value is not available, and
  nothing of B
- Given a ticket was Blue and is Red now, when Ana reads its history, then she sees it by today's rule. A field that she may not
  read is left out of the old entries too

### S-025.3: Change only what is allowed

As an app developer, I can say which fields a role may change, so that nobody widens their own access through a change.

Acceptance criteria:

- Given a Red ticket, when Ana changes its `subject`, then it succeeds. When she changes `billingNotes`, then it fails with
  `access.field_denied`, which names the field, and nothing is saved. It also fails when she sends the value it already has
- Given Ana also has `billing`, when she changes both fields on a Red ticket, then it succeeds. When she changes the `subject` of
  ticket B, then it fails: no single grant covers this record and this field
- Given a Red ticket, when Ana moves it to team Blue, then it fails with `access.denied`: the rule must hold before and after
- Given a role allows a wider state after the change, when Ana moves the ticket to Blue, then it succeeds
- Given Ana creates a ticket for team Blue, when she saves it, then it fails with `access.denied`
- Given a restriction on `ticket.close`, when someone with every grant closes a ticket that does not meet it, then it fails with
  `access.denied` and the message of the restriction
- Given somebody moves a ticket to Blue while Ana saves it, when both arrive together, then Ana's change is never made on a Blue ticket
- Given Ana may run `ticket.reply`, and has no right to `message.create`, when she replies, then it succeeds. If the reply calls
  `ticket.wait`, she needs the right to that too

### S-025.4: Close when a value is missing

As an app developer, I can trust that a gap in the data opens nothing, so that I need not think of every empty field.

Acceptance criteria:

- Given a ticket without a team, when Ana lists tickets, then it is not there
- Given a grant for tickets whose team is not Blue, when its holder lists tickets, then the one without a team is not there. A grant
  for tickets that have no team does show it
- Given a grant for tickets whose approvers are all active, when a ticket has no approver, then it is not there
- Given Ana's teams cannot be loaded, when she reads tickets, then grants that use them allow nothing, and restrictions that use
  them refuse
- Given a role that an administrator made names a field that a later release removed, when its holder uses it, then that grant allows
  nothing, a restriction with that field refuses, and the app reports both

## Limits

- **A condition** has at most 100 comparisons, 8 levels, 500 values in a list, and crosses at most 2 relations. More gives
  `access.invalid_rule`. The numbers are starting values of the design plan.
- **Order:** if no grant names the action, the answer is `access.denied` before any record is read. If one does, a record that the
  person may not read looks as if it did not exist, and one that they may read gives `access.denied`.
- **What this does not stop:** someone who may see totals can compare two of them and work out a value.

## Both databases

For the same records, roles and requests, both give the same records, totals and errors.

## Not included

- Handing out roles, agents and tokens, asking why, how soon a change counts, and how many rules one person can have (S-042).
- **Whose rights count when one plugin calls another.** This is not decided. It must be, before the first plugin that reads records.
- Roles for a part of a workspace, such as one project (AUT-07), and rules for drafts and languages.
- Sharing one record (AUT-04), and approval by a second person (AUT-13).
- Search in an outside engine (AUT-16), and live updates.

## Open questions

None.

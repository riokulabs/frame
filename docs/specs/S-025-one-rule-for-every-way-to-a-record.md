# S-025: One rule for every way to a record

Status: accepted

## Purpose

An app developer says once who may see and change what. The answer is the same in a list, a count, a search and a change. Where no
rule allows something, or a value is missing, the answer is no.

A **role** is a named set of grants. A **grant** allows an action, perhaps under a condition, and perhaps for some fields. A
**restriction** is a condition that everyone must meet. An **attribute** is a fact about the person, such as their teams.

The example is the app of RFC 4 with roles of its own. Ana is in team Red. Her role `agent` lets her read and change tickets of her
teams, except the field `billingNotes`. Where a criterion says so, she also has `billing`: it reads all tickets with all fields, and
changes only `billingNotes`. Ticket B belongs to team Blue. A ticket has messages, which are append-only (S-020), and tasks, which people may change and delete.

Follows AUT-01, AUT-02, AUT-05, AUT-06, AUT-08, AUT-17, BEH-19, FND-20, CON-16 and RFC 4. S-042 says who may hand out roles.

## Stories

### S-025.1: Write a rule once

As an app developer, I write each rule once and hear about its mistakes before the app runs, so that no way to a record is forgotten.

Acceptance criteria:

- Given a new collection that no role names, when anyone reads or changes it, also a plugin with its system role, then it fails with
  `access.denied`
- Given a role names an action, field or attribute that does not exist, or a condition that the database cannot check, when the app
  is checked, then it fails with `access.invalid_rule`. One run reports all such mistakes, each with its role and place
- Given a role may read a `message` whose ticket it may not read, because of a condition or a restriction, when the app is checked, or a role or restriction is saved in a workspace
  (S-042), then there is the warning `access.wide_child`, which names the role and both collections. It also comes if nobody can show that there is no such message, for
  example when the grant for messages repeats "the team of its ticket is one of mine" and a restriction hides confidential tickets. It does not come when the grant follows the ticket (S-025.2), or
  when nothing keeps any ticket from the role
- Given a role may create tickets, but not set a required field that has no default, when the app is checked, then it gives the
  warning `access.cannot_create`
- Given a hook of a plugin reads tickets, and the system role of the plugin has no grant for it, when Ana's action starts the hook, then the
  read fails with `access.denied`, although Ana may read them
- Given a plugin uses a service that another plugin provides, when that reads or changes a record, then both plugins need the right to it. If code that runs with Ana's rights
  uses the service, then she and the plugin that provides it do. No right is ever added to that of another

### S-025.2: Get the same answer everywhere

As a member, I can trust that a record hidden from others shows nowhere, so that I can write down what is confidential.

Acceptance criteria:

- Given a Red ticket, when Ana opens or lists it, then `billingNotes` is not in the answer, which names it as a field that she may not
  read. It is never shown as empty. When she saves the ticket, the notes stay as they are
- Given 10 Red and 7 Blue tickets, when Ana lists, counts, searches, groups or exports them, or picks them for a bulk change, then each
  way gives the same 10
- Given ticket B, when Ana reads, changes, deletes or links to it by its ID, then the answer equals the one for an ID that nobody has
- Given a message of ticket B, when Ana lists messages, and her grant follows the ticket, then it is not there
- Given a restriction hides a confidential Red ticket from Ana, when she reads messages in any way, and her grant follows the ticket, then those of this ticket
  are not there either. To follow a ticket means its whole rule, with every restriction
- Given a Red ticket has a customer whom Ana may not see, when she reads the ticket, then the customer is marked as unavailable, as a
  deleted one would be. When she saves the ticket with that mark, the link stays
- Given Ana may read tickets, and may read their `billingNotes` on none of them or on some only, when she filters, sorts, searches or groups by it, or asks for its
  sum, smallest or largest value, then it fails with `access.field_not_readable`: the order alone would tell
- Given a Red ticket has a customer whom Ana may not see, when she filters tickets by the name of the customer, then it is never
  found that way. When she sorts by it, the name counts as empty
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
  ticket B, then it fails with `access.field_denied`: no single grant covers this record and this field
- Given Ana's grant covers all fields of a ticket except `billingNotes`, when `csat` adds the field `skip` to tickets, then the grant does not cover it, neither for reading nor for changing,
  until somebody names it there. That holds as well for a grant that names no fields
- Given such a grant in a role of the app, when a later release adds the app's own field `internalMargin`, then the grant covers it, and the plan of the migration says so (S-023). In a
  role that was made in a workspace, it does not (S-042)
- Given a Red ticket, when Ana moves it to team Blue, then it fails with `access.denied`: the rule must hold before and after
- Given a role allows a wider state after the change, when Ana moves the ticket to Blue, then it succeeds
- Given Ana creates a ticket for team Blue, when she saves it, then it fails with `access.denied`
- Given a restriction on `ticket.close`, when someone with every grant closes a ticket that does not meet it, then it fails with
  `access.restricted` and the message of the restriction. If they may not read the ticket, the answer is the one for an ID that
  nobody has, without the message
- Given somebody moves a ticket to Blue while Ana saves it, when both arrive together, then Ana's change is never made on a Blue ticket
- Given Ana may run `ticket.reply`, and has no right to `message.create`, when she replies, then it succeeds. If the reply calls
  `ticket.wait`, she needs the right to that too
- Given Ana may run `ticket.merge`, when she sends a Red ticket and the ID of ticket B, then the answer is the one for an ID that nobody
  has, and nothing is saved. The code of an action reads with the rights of the person, and what it writes covers only new
  records and those that the person may read. An action that runs with a system role (S-022) uses the rights of that role
- Given `csat.survey.submit` runs with a system role that reads every survey, when Ana sends the ID of one that she may not read, then the answer is the one for an ID
  that nobody has, and nothing is saved. That holds for every record that she names in what she sends. Only an action that openly says that this is not
  needed goes on, and the action catalog shows that (S-022)
- Given `task` goes along with a deleted ticket (`cascade`), when Ana deletes a Red ticket, then she needs the right to delete tickets like this
  one, and a grant to delete tasks, whatever its condition. With both, all its tasks go, also those that she may not read. Without the
  second, it fails with `access.denied` for every ticket, with or without tasks, and names only the collection
- Given the collection that goes along is append-only, such as `message`, or belongs to a plugin, when she deletes
  the ticket, then she needs no grant for that collection beside the right to delete the ticket (DAT-47). Restrictions still hold
- Given a restriction on deleting tasks that one of them does not meet, when Ana deletes the ticket, then it fails with
  `access.restricted`, which names the collection and not the task, and nothing is deleted. That holds for every collection that
  goes along, also an append-only one or one of a plugin: a restriction is never passed over, only the grant is not asked for there
- Given tickets lose their team when it is deleted (`unlink`), and the condition of a grant or restriction uses `ticket.team`, when
  somebody deletes a team, then they also need the right to read every ticket and to change its team. Without it, it fails with
  `access.denied` for every team, with or without tickets, and names the collection and the field. Otherwise the tickets of Blue would
  open to whoever may read tickets without a team
- Given an action of one's own that writes `ticket` or `team` as a whole (S-022), when it deletes a record, then what goes along or loses its
  link needs the same rights as with `ticket.delete` or `team.delete`. If the action itself says that it writes `task`, or for a team
  `ticket.team`, then the right to run it covers that too, and no second one is needed (BEH-19). An action that runs with a system role
  needs these rights for that role
- Given a restriction on deleting tickets, tasks or messages, when any action deletes one, whatever it says that it writes, then the
  restriction holds
- Given no condition uses the field, when the record that it points to is deleted, then the right to delete that record is enough. The
  answer does not say whether other records lost it

### S-025.4: Close when a value is missing

As an app developer, I can trust that a gap in the data opens nothing, so that I need not think of every empty field.

Acceptance criteria:

- Given a ticket without a team, when Ana lists tickets, then it is not there
- Given a grant for tickets whose team is not Blue, when its holder lists tickets, then the one without a team is not there. A grant
  for tickets that have no team does show it. A restriction "the team is not Blue" refuses the ticket without a team
- Given a grant for tickets whose approvers are all active, when a ticket has no approver, then it is not there
- Given Ana's teams cannot be loaded, when she reads tickets, then the whole request fails as S-052.2 says, also where another
  grant would be enough
- Given a role that an administrator made names a field that a later release removed, when its holder uses it, then that grant allows
  nothing, a restriction with that field refuses, and the app reports both

## Limits

- **A restriction on deleting** can tell that a hidden record exists: whoever deletes a ticket hears that one of its tasks may not
  go. The other way would be to delete it.
- **The limit for the records of one action** (S-049) counts all that are there, also hidden ones. So whoever adds hundreds of their own can learn how many hidden ones there are, and never what they hold.
- **A condition** has at most 100 comparisons, 8 levels, 500 values in a list, and crosses at most 2 relations. More gives
  `access.invalid_rule`. The numbers are starting values of the design plan. All conditions for one right in one collection, those of every role and
  restriction counted, have at most 500 values together. More gives the same error.
- **The answer for an ID that nobody has** is `data.not_found`, here and in every spec that speaks of it.
- **Order:** if no grant names the action, the answer is `access.denied` before any record is read. After that, a record that the
  person may not read always looks as if it did not exist.
- **An action with a system role** is held to the records that a person names by their ID. If its code looks a record up by something else that they sent, such as a number or a
  reference, its author has to check that they may read it.
- **What this does not stop:** someone who may see totals can compare two of them and work out a value.

## Both databases

For the same records, roles and requests, both give the same records, totals and errors.

## Not included

- Handing out roles, agents and tokens, asking why, how soon a change counts, and how many rules one person can have (S-042).
- Roles for a part of a workspace, such as one project (AUT-07), and rules for drafts and languages.
- Sharing one record (AUT-04), and approval by a second person (AUT-13).
- Search in an outside engine (AUT-16), and live updates.

## Open questions

None.

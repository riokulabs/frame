# S-063: Change many records in one go

Status: accepted

Decisions used: BEH-01, BEH-03, AUT-03, CON-16, DAT-11 (Agreed); BEH-06, BEH-09, CON-07 (Recommended)

**More than 100 records need jobs** (BEH-03). Up to 100, and "all or none", do not wait for them.

## Purpose

A supplier had a fault, and Ana has to close 400 tickets. She does it in one go, hears about each of them, and closes no ticket that she
could not have closed alone.

A **bulk change** runs one action with one input on many records. The **selection** is a list of IDs, or a question, such as "all open
tickets about the fault". Each record gets a **result**: `done`, `unchanged` when it was like that already, `failed` with an error, or
`not_tried`.

For each record, everything holds that holds for the action alone: rights (S-025), saving and history (S-049), hooks, events and errors
(S-051). It holds for a person, an agent, a token and a plugin.

## Stories

### S-063.1: See it before I do it

As a member, I can see what a bulk change will hit, so that a wrong search does no harm.

Acceptance criteria:

- Given Ana asks for a dry run, when she gets it, then she sees how many records were found, how many of them she may not change, and
  for the first 20 what S-051.5 shows. Nothing is changed
- Given a question, when Ana starts the change, then the records are fixed at that moment. A ticket that matches later is not touched
- Given she saw 400 in the dry run and sends this number along, when more or fewer are found at the start, then it fails with
  `bulk.selection_changed`, and nothing is changed
- Given a question finds nothing, or a list is empty, when it is sent, then it fails with `bulk.nothing_selected`. A question without
  any condition fails with `input.invalid`, unless Ana says that she means all
- Given more records than allowed, when it is sent, then it fails with `bulk.too_many`, which names the limit, and nothing is changed

### S-063.2: Hear about each one

As a member, I can see what happened to each record, so that I take care only of those that failed.

Acceptance criteria:

- Given 400 tickets of which 3 are locked, when the change has ended, then 397 are `done`, and 3 have `failed` with `data.locked`, each
  with its ID. The numbers of all results add up to 400
- Given up to 100 records, when Ana sends the change, then the answer has all results. What was not begun after 5 seconds is `not_tried`
- Given more than 100, when she sends it, then the answer has the ID of the bulk change. With it she can ask at any time how far it is,
  and for the results so far
- Given a ticket was changed by somebody else after the records were fixed, when its turn comes, then it fails with
  `data.version_conflict`, and the change of the other person stays. For a list, Ana can send the version that she saw of each. Without
  it, the version at the start counts
- Given an ID stands in the list twice, when the change runs, then it counts once
- Given the change has ended, when Ana wants to do the rest, then she can start a new one for all that failed or were not tried, without
  naming them. For these, the versions at the new start count
- Given Tom reads the history of a ticket, when it was changed in this way, then the entry names Ana, and says that it was part of a
  bulk change

### S-063.3: All or none

As a member, I can ask that all are changed or none, so that things that belong together stay together.

Acceptance criteria:

- Given Ana asks for all or none, when one record fails, then none is changed, and the error is that of the first one that failed, with
  its ID
- Given more than 500 records, with all that goes along (S-049), when she asks for that, then it fails with `data.too_many_records`

### S-063.4: Never twice, and to the end

As a member, I can rely on it that a fault in between does no harm, so that no customer gets two mails.

Acceptance criteria:

- Given Ana heard nothing and starts the same again with the same repeat key, when the first one ended or still runs, then she gets its
  ID or its answer, and nothing runs again (S-051.2)
- Given a server is killed or replaced in the middle, when more than 100 records were sent, then another one goes on by itself. With up
  to 100, Ana sends the same again with its repeat key, gets the results of those that are done, and the others are tried now
- Given any such fault, when it is over, then each record is changed at most once, and its result says what is true. A record is never
  `done` without its change, or changed without `done`
- Given the database fails for a time while more than 100 are changed, when it is back, then the change goes on. The records in between
  do not fail because of that
- Given Ana, or somebody who may stop the jobs of Acme, stops it, when that arrives, then at most 100 more are changed. The rest are
  `not_tried`, and those that are done stay done
- Given two bulk changes hit the same record, when both run, then S-049.1 decides, as for two people

### S-063.5: No more than one by one

As an owner, I can allow bulk changes on their own, so that somebody who may close a ticket does not close all by mistake.

Acceptance criteria:

- Given Ben may close tickets and has no right to bulk changes, when he sends one, also with a single record, then it fails with
  `access.denied`
- Given Ana names a ticket that she may not read, one that was deleted, and an ID that nobody has, when it runs, then all three have the
  same result: `failed` with `data.not_found`
- Given a question, when tickets match that Ana may not read, then neither the dry run, the count nor the results tell of them (S-025)
- Given Ana loses the right to a ticket or to the action while it runs, when its turn comes, then it is not changed, at the latest 100
  records later. If she is suspended, or her token is stopped, then the rest are `not_tried`, and the change has ended with that error
- Given a result, when Ana reads it, then it has IDs and errors, and no value of a record. A colleague who asks for her bulk change gets
  the answer for an ID that nobody has. Who may see the jobs of Acme sees that it runs, the action, whose it is and the numbers, but no
  IDs
- Given an agent, when it sends a bulk change of more than 25 records, then it counts as `risky`, also if the action alone is not. For a
  question, the number that it finds counts

## Limits

| What                                            | At most                                      |
| ----------------------------------------------- | -------------------------------------------- |
| IDs in a list                                   | 1,000                                        |
| Records that a question may find                | 100,000                                      |
| Records whose results come with the answer      | 100, begun within 5 seconds                  |
| Records with "all or none"                      | 500, within 5 seconds                        |
| Bulk changes of one workspace that are not done | 20                                           |
| How long the results are kept                   | 7 days, then as if they had never been there |

- 1,000, 100, 500, 25 and 7 days are from the design plan. 100,000 and 20 are proposed here. A test may change all of them.
- **A bulk change counts as one request** (S-056). A 21st that is not done fails with `limit.exceeded`. How its records share the
  servers with the work of others waits for a test (BEH-11), and nothing is promised here.
- **If several errors apply,** the first of these comes: those of S-056, `access.denied` for the action or for bulk changes,
  `input.invalid`, `request.key_reused`, `bulk.nothing_selected`, `bulk.too_many`, `bulk.selection_changed`. For each record, the order
  of S-051 holds.
- **Each record has its own events and jobs.** Closing 400 tickets can send 400 mails. The dry run names what would follow.
- The records are done in no promised order, and others can see some changed and some not. Only "all or none" hides that.
- **Whoever may change one record can change many** by asking often. The right to bulk changes stops mistakes, and not somebody who
  means harm.

## Both databases

No difference in results and errors.

## Not included

- Records from a file (DAT-37), adding many records, and another input for each record.
- Undoing a bulk change, and a pause. Whoever stops one can do the rest later.
- Several actions in one go. An app developer writes an action for that.
- Changes across workspaces, and bulk changes at fixed times.
- Who says yes to a `risky` one.

## Open questions

None.

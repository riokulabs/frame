# S-050: Find records

Status: accepted

Decisions used: DAT-08, DAT-09, DAT-11, AUT-02 (Agreed); DAT-16, DAT-20, DAT-21, DAT-39, DAT-41, AUT-06 (Recommended)

**One part waits for a test:** how fast a first page is (Q-DAT-10). Until then nobody promises a time.

## Purpose

Every morning, Tom looks for the open tickets that have waited longest. The list has to be complete, and
silent about what he may not see.

A **question** says which records of one collection somebody wants, in which order, and how many at once. It may ask for a count or
for totals. A **mark** is what the answer to one page gives for asking the next, and another thing than a mark in the feed (S-060).

A ticket has a `subject`, a `priority` (`low`, `normal`, `high`), a `status`, a `team` that may be empty, and a customer. S-025 says who finds what, also
through a relation, and S-024 keeps to one workspace. All of this holds for a person, an agent, a job and a plugin.

## Stories

### S-050.1: Find what fits, and nothing else

As a member, I can say what I look for, so that no ticket is missing without my knowing.

Acceptance criteria:

- Given a ticket without a team, when Tom asks for "team is not Blue", then it is there. Of those that he may read, "not" always gives exactly
  the ones that the condition without it leaves out, but for a hidden customer, below. A rule for access differs on purpose (S-025.4)
- Given a field is empty, when it is compared by "smaller", "larger", "contains" or "starts with", then it does not fit. "Is empty" finds it,
  and an empty text is not found that way
- Given an empty list of values, when Tom asks for "is one of", then nothing fits. An empty value never means "all"
- Given a customer `Müller`, when Tom asks for the name `muller` without regard to case and accents, then it is found. When he asks for exactly
  `muller`, or `Müller` with a space behind it, then it is not
- Given a condition on related records, such as "some of its tasks are open", when a ticket has none that Tom may read, then "some" does not
  fit, and "none" and "all" do. Their number counts only those that he may read
- Given a ticket has a customer whom Tom may not see, when he asks for that customer by its ID, or for
  anything about it, also with "not" or "is empty", then the ticket is not found that way. "Has no customer" does not find it either, since the ticket itself shows one as unavailable (S-025)
- Given "due today", when the question names no time zone, then the day is that of the workspace's zone. "Now" is one moment for the whole
  question
- Given Tom looks for `100%` or `a_b` anywhere in a text, when he gets the list, then only texts with exactly these characters are in it
- Given a misspelled field, a comparison that its type does not allow, or a value of the wrong kind, when Tom asks, then it fails with
  `input.invalid`, which names the place and not the value, and nothing is read
- Given code of an action has to be certain that there is no earlier refund for an order, when it says so and those for whom it asks may not read every refund, then it
  fails with `access.denied`, whether one is hidden or not. If it does not say so, a hidden one is as good as none, and the money could be paid twice
- Given Tom may read no ticket at all, when he asks, then it fails with `access.denied`. If he may read some and none fits, the list is empty

### S-050.2: Go through a long list

As a member, I can go through a list page by page, so that I see each ticket once.

Acceptance criteria:

- Given 1,000 tickets of which 300 have the same priority, when Tom goes through all pages and nobody changes anything, then each is there
  exactly once
- Given others add, change and delete tickets meanwhile, when he goes on, then each ticket that kept its place in the order is there
  exactly once. One that moved may come twice or not at all
- Given the ticket at the end of a page was deleted, when he asks for the next page, then it goes on behind its place
- Given he lost a role or left a team between two pages, when he asks for the next one, then it holds only what he may read now. If he may no
  longer read a field sorted by on every ticket, then it fails with `access.field_not_readable`
- Given a mark that was changed, or that comes from another person, question or workspace, or from before the rules for its order changed, when it is
  sent, then it fails with `data.page_mark_invalid`, and he starts again
- Given he sorts by the name of the team, when some tickets have none, then these come first, and last in the opposite order
- Given he sorts by `priority` or `status`, when he gets the list, then the order is that of the options or states in the schema
- Given he sorts by `subject`, when he gets the list, then case and accents do not count: `Äpfel`, `apple`, `Zebra`. Without its accent, the first is `apfel`
- Given Tom saved a ticket and asks for a list that has to be current, when he gets it, then his change is in it. Without this wish, a list
  may lag behind where the app reads from a copy of the database

### S-050.3: Know how many

As a member, I can ask how many there are, so that I can plan my day.

Acceptance criteria:

- Given Tom did not ask for a count, when he gets a page, then it says only whether there are more
- Given 12,000 tickets fit, when he asks for a count, then the answer is "more than 10,000". With 10,000, it is 10,000. If
  he asks for the exact count, it is 12,000
- Given two of 40 tickets are hidden from him, when he counts, then it is 38, and nothing tells of the two

### S-050.4: Get totals

As a member, I can get sums and averages, so that I need no other program for them.

Acceptance criteria:

- Given orders with `"0.10"` and `"0.20"`, when their sum is asked for, then it is exactly `"0.30"` on both databases. A sum may have more
  digits than one value can have
- Given some values are empty, when the average is asked for, then these do not count. The question says how many digits, and it is rounded
  half away from zero
- Given no order fits, when totals are asked for, then the count is 0, and sum, average, smallest and largest are empty
- Given amounts in euro and dollar, when a sum is asked for without a group for each currency, then it fails with `input.invalid`
- Given a field of the type `float`, when its sum or average is asked for, then it fails with `input.invalid`: the databases could differ
- Given Tom may read `margin` on some orders only, when he asks for its average, then it fails with `access.field_not_readable`, as for its sum
  (S-025)
- Given groups by month, when an order was paid at 23:30 UTC on 31 January, then it is in February for the zone `Europe/Berlin`
- Given groups by team, when some tickets have none, then these are a group of their own
- Given groups by customer, when Tom may not see three of the customers, then their tickets are one group, marked as unavailable. It does not
  say how many customers it stands for

### S-050.5: Slow nobody down

As an app developer, I can rely on limits, so that one question does not stop everybody else.

Acceptance criteria:

- Given a question above a limit below, when it is asked, then it fails with `data.query_too_large` before anything is read. The error names
  the limit, the number and the part of the question
- Given a question that takes longer than 5 seconds in the database, or 60 in a job, when the time is over, then it fails with
  `data.query_too_slow`, and the database no longer works on it. No part of an answer is given
- Given Tom looks for a word anywhere in the `subject`, when no other condition of his question that also has to hold narrows the list by an index,
  then it fails with `data.query_too_large`, which says so. What his rights leave out does not count, so the answer is the same for everybody
- Given a question fails or is slow, when the app reports it, then the report has no value from its conditions

## Limits

| What                                                       | At most                        |
| ---------------------------------------------------------- | ------------------------------ |
| Records on a page                                          | 200, and 25 if nothing is said |
| Comparisons in one question, and levels                    | 100 and 8                      |
| Values in one "is one of"                                  | 1,000                          |
| Relations crossed in one condition, one inside the other   | 2                              |
| Relations, parts, and values in all lists of one condition | 10, 200 and 10,000             |
| Levels of related records that come along                  | 3                              |
| Records in one answer, with related ones                   | 10,000                         |
| Page numbers in place of marks                             | up to the 10,000th record      |
| Fields to sort by                                          | 3                              |
| Fields to group by, and groups                             | 3 and 1,000                    |

- **Together with the access rules,** a question within these limits can still be too large. Then it fails with `data.query_too_large` as well. The error has the numbers of the question, says that it is too
  large together with the rules, and nothing else about them.
- These are starting values of the design plan. The records in one answer are worked out from the page and the related records that the
  question allows, not from those that exist. Too many groups show only while counting. Then it fails too, and no group is left out in
  silence.
- **Order:** after the fields asked for, the ID decides, in the direction of the last of them. Without any field, the oldest ID comes first.
- **Groups** of a `string` go by the exact characters. They come in the order of the fields grouped by. For groups by day, week, month or year, all of them
  from the first to the last value count, also those without a record. Nobody groups by `text`, `float`, `money` or `period`, and by a
  `zonedDatetime` only for a day, week, month or year. That fails with `input.invalid`.
- **No order** has `text`, `money`, `period` and a relation itself. A list is sorted by a field of the related record instead, and a hidden
  one counts as empty (S-025). A `float` cannot be asked for an exact value. A secret can be in no question.
- **A `zonedDatetime`** is compared by its moment, and lists are sorted by it. It cannot be asked for an exact value, because 8 in Berlin and
  7 in London are one moment and two appointments: that fails with `input.invalid`. "Not before and not after" finds that moment. When the
  rules of a zone change, such a record can stand in the wrong place in a list until its time or its zone is changed.
- **Case and accents:** `ß` and `ø` stay letters of their own, so `strasse` does not find `Straße`. Only a `string` can be compared that way.
  For a `text` it fails with `input.invalid`. A `unique` value counts by its exact characters: `X1` and `x1` are two.
- **"Smaller" and "larger"** go by the exact characters of a text, and the order of a list does not. So in a list by name, "larger than `M`" also finds `anna` and
  `müller`, since all small letters come after the capitals, and leaves out `Anna`.
- **If several errors apply,** the first of these comes: `access.denied`, `input.invalid`, `data.page_mark_invalid`, `data.query_too_large`,
  `access.field_not_readable` (S-025). A condition that is too large is not looked into further, so a mistake inside it is named only once it is
  small enough.
- **To be certain that there is only one,** asking first is not enough: two can ask at the same moment. A `unique` field, or a scarce thing (S-015), refuses the second.
- **A mark** shows nobody what it holds, such as a value of a field sorted by.
- **Gaps tell something:** whoever sees the numbers 1001 and 1005 knows that others were made between them (`number`), and an ID tells when its
  record was made.
- **A count or total** can differ from the page beside it if somebody changes records just then.

## Both databases

The same question over the same records gives the same records, order, counts, totals and errors, except `data.query_too_slow`.

## Not included

- Search by relevance, and order by the rules of one language, such as Swedish.
- Lists of drafts and languages (S-026, S-044), of other workspaces, and of deleted records.
- Saved questions, stored totals, exports, and how another program sends a question (S-043).
- Limits for all questions of a workspace together (SHR-01).
- Refusing an order without an index for very large collections. A schema file cannot call a collection large yet.

## Open questions

None.

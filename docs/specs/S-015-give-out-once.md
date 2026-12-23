# S-015: Give out a scarce thing once

Status: accepted

Decisions used: DAT-07, DAT-15 (Agreed); BEH-06, DAT-06, DAT-21, DAT-39, CON-07 (Recommended); UCS-02 (Needs a test)

**Four criteria and one number wait for a test** (Q-UCS-2), marked "(waits)": 1,000 people at once on both databases, while a server is killed.
Nobody promises them before. If it fails, UCS-02 decides anew how a thing is given out. What is written here stays, but for these numbers.

## Purpose

Two people see that the last tent is free, and both say yes to a customer.

To **allocate** is to give out a thing for a period, a number of equal things, with or without a period, or a value such as a seat. It is saved together with the
booking, or neither is. A **hold** is an allocation that ends by itself. Examples: a tent, ten equal chairs, seat `A12`. The chairs are
given out without a period, unless one is named.

A booking is a record like any other: S-049 says how it is saved, S-051 how an action runs, and S-025 who may do what.

## Stories

### S-015.1: Give a thing to one person only

As a member, I can say yes to a customer when I hear yes, so that I never take it back.

Acceptance criteria:

- (waits) Given a free tent, when 1,000 requests ask for the same weekend at once, then exactly one is booked. Each of the others fails with
  `allocation.taken`, or with `system.busy` if it waited too long (S-052), and then nothing of it is saved
- Given the tent is booked until Sunday 10:00, when I book it from Sunday 10:00, then it is booked. From 09:59 it fails with
  `allocation.taken`
- Given that booking also blocks two hours for cleaning, when I book from 11:00, then it fails with the same code, and the booking still
  ends at 10:00
- (waits) Given nine of the ten chairs are given out, when two requests ask for one each at once, then exactly one gets it
- Given ten chairs, six of them given out from Saturday to Sunday 10:00 and four from Sunday 10:00 to Monday, when I ask for five from Saturday to
  Monday, then it fails with the same code. Four are booked: at every moment of a period, all that is given out together counts
- (waits) Given ten chairs, when 1,000 requests ask at once for one to three each, for periods that overlap, then at no moment more than ten are
  given out, and nobody is refused for whom enough were left
- Given seat `A12` is given out, or two chairs are left and I want three, when I ask, then it fails with the same code
- Given seat `A12` is given out, when I ask for `a12`, then it is the same seat, and taken. With a space before or after, it fails with
  `input.invalid`
- Given an action books two tents and one is taken, when it runs, then neither is booked
- Given my booking is deleted, or goes to a state of the category `canceled`, when somebody asks next, then the tent is free
- Given my booking is moved to a period that is taken, when I save it, then it fails, and my old period is still mine
- Given the tent is taken, when a plugin, an import or a job books it, or a deleted or canceled booking of it comes back, then it fails with
  the same code. Nothing goes around this: it holds for every way in which a booking is saved

### S-015.2: Learn nothing about others

As a member, I hear that a thing is taken and no more, so that customers stay private.

Acceptance criteria:

- Given `allocation.taken`, when I read the answer, then it names what I asked for, and no person, record, period or number of others
- Given a tent that I may not see, or one of another workspace, when I ask for it, then I get `data.not_found`, taken or free. If I may
  not book at all, I get `access.denied` in every case
- Given an end before its start, or zero chairs, when I ask, then I get `input.invalid`

### S-015.3: Keep what was promised

As a member, I still have what I heard yes to, so that a failed server costs no customer.

Acceptance criteria:

- (waits) Given I heard yes, when a database server is killed right after, then my booking is there, and nobody else has the tent, when the
  server is back or another one took over. This holds for each failure that the state of S-052.4 names as survived
- Given the connection breaks before I hear anything, when I repeat the request with the same repeat key, then I get the first answer (S-051.2), and there is one booking
- Given a dry run, or an action that waits for a person's yes, when somebody else asks, then they get the tent. Whoever has to keep it meanwhile makes a hold

### S-015.4: Keep a thing for a short time

As a member, I can keep a tent while the customer thinks, so that it is free again if they leave.

Acceptance criteria:

- Given a hold without a time, when it is made, then it lasts 10 minutes. For more than 60 minutes it fails with `input.invalid`
- Given my hold, when somebody else asks, also while I turn it into a booking, then it fails with `allocation.taken`, which does not say
  that it is a hold
- Given a hold that is over or was ended, when somebody asks, then they get the tent at once. When I turn that hold into a booking, or
  one for the second time, it fails with `allocation.hold_expired`, also if the tent is free. A repeat with the same repeat key gets the first answer
- Given another member's hold that I may not see, when I turn it into a booking or end it, then I get `data.not_found`
- Given I may see the holds of others (S-025), when I list them, then each is marked as a hold, with its member, thing and end. Turning
  one into a booking fails with `access.denied`. So does ending one, unless I have the right to that
- Given my agent or my token makes a hold, when I look, then it is mine, and I can turn it into a booking or end it
- Given two servers whose clocks differ by five minutes, when a hold ends, then it ends for both at the same moment

### S-015.5: Say what is given out

As an app developer, I can say in the schema what a booking takes, so that no code of mine can forget to ask.

Acceptance criteria:

- Given `booking` says that it takes the `tent` that it names, for its `period`, when the files are merged, then each booking takes a tent,
  whoever saves it. The same goes for a number out of a pool, alone or for a
  period, and for a value such as a seat
- Given a description that names a field that is not there or has the wrong type, or a thing in a `global` collection, when the files are
  merged, then it fails with `schema.invalid_value`, which names the place. A thing that all workspaces share would tell one of another
- Given bookings exist already and two of them overlap, when the description is added, then the migration fails before it changes anything,
  and says how many overlap, and not which

## Limits

- At most 20 things in one action (UCS-02). More gives `input.invalid`. Restoring has no such limit, because a deleted customer can bring back
  more bookings than that. The limits of S-049, such as 500 records, and of S-051 hold for both.
- (waits) 95 of 100 requests are answered within 250 ms, with 1,000 people at once on 1,000 things.
- Values such as a seat are compared without regard to case and accents, as in S-050, unlike a `unique` field.
- A period includes its start and not its end, in milliseconds. One without an end takes the thing from its start on for ever.
- Giving out a tent changes the booking and not the tent: its version stays. So nobody who edits the tent is disturbed, and nobody learns of a
  booking that way.
- **If several errors apply,** the order of S-049 holds. `allocation.hold_expired` and `allocation.taken` come last, in this order.
- A pool made smaller than what is given out gives out nothing until enough is back, for a period only at the moments where too much is given out.
- Someone who may book can keep things from others by holding them again and again, until somebody with the right to it ends the holds. A
  hold of a member who was suspended ends at its time, like any other.
- **A share link cannot hold:** its users cannot be told apart, and one of them could keep everything. This is decided for the time when there are
  share links (AUT-04).
- By asking often, also in a dry run, they can find out how many are left and until when, but not who has them.

## Both databases

The same answers. If two requests collide in the database, the framework repeats one (S-049.2). On a Galera cluster, all changes go to one server (DAT-15).

## Not included

- Repeated bookings, finding a free time, and prices.
- Telling somebody that a hold has ended.
- Numbers without gaps, and stopping somebody who changes the database directly.
- How the description is written in a schema file. It comes with the design, as an addition to S-020.

## Open questions

None.

# S-015: Give out a scarce thing once

Status: draft

**Waits for Q-UCS-2,** which has no result yet (1,000 people at once on both databases, while a server is killed). If it fails, UCS-02
is decided again.

## Purpose

Two people see that the last tent is free, and both say yes to a customer.

To **allocate** is to give out a thing for a period, a number of equal things, or a value such as a seat. It is saved together with the
booking, or neither is. A **hold** is an allocation that ends by itself. Examples: a tent, ten equal chairs, seat `A12`.

Follows UCS-02, BEH-06, DAT-06, DAT-07, DAT-21, DAT-39, CON-07, CON-16, TEN-02, RFC 3, S-022 and S-025.

## Stories

### S-015.1: Give a thing to one person only

As a member, I can say yes to a customer when I hear yes, so that I never take it back.

Acceptance criteria:

- Given a free tent, when 1,000 requests ask for the same weekend at once, then one is booked, and 999 fail with `allocation.taken`
- Given the tent is booked until Sunday 10:00, when I book it from Sunday 10:00, then it is booked. From 09:59 it fails with
  `allocation.taken`
- Given that booking also blocks two hours for cleaning, when I book from 11:00, then it fails with the same code, and the booking still
  ends at 10:00
- Given nine of the ten chairs are given out, when two requests ask for one each at once, then one gets it
- Given seat `A12` is given out, or two chairs are left and I want three, when I ask, then it fails with the same code
- Given seat `A12` is given out, when I ask for `a12`, then it is the same seat, and taken. With a space before or after, it fails with
  `input.invalid`
- Given an action books two tents and one is taken, when it runs, then neither is booked
- Given my booking is cancelled or deleted, when somebody asks next, then the tent is free
- Given my booking is moved to a period that is taken, when I save it, then it fails, and my old period is still mine
- Given the tent is taken, when a plugin, an import or a job books it, or a deleted booking of it is restored, then it fails with the
  same code

### S-015.2: Learn nothing about others

As a member, I hear that a thing is taken and no more, so that customers stay private.

Acceptance criteria:

- Given `allocation.taken`, when I read the answer, then it names what I asked for, and no person, record, period or number of others
- Given a tent that I may not see, or one of another workspace, when I ask for it, then I get `data.not_found`, taken or free. If I may
  not book, I get `access.denied` in both cases
- Given an end before its start, or zero chairs, when I ask, then I get `input.invalid`

### S-015.3: Keep what was promised

As a member, I still have what I heard yes to, so that a failed server costs no customer.

Acceptance criteria:

- Given I heard yes, when a database server is killed right after, then my booking is there when it is back
- Given the connection breaks before I hear anything, when I repeat the request with the same repeat key, then I get the first answer,
  and there is one booking
- Given a dry run, or a request that waits for approval, when somebody else asks, then they get the tent

### S-015.4: Keep a thing for a short time

As a member, I can keep a tent while the customer thinks, so that it is free again if they leave.

Acceptance criteria:

- Given a hold without a time, when it is made, then it lasts 10 minutes. For more than 60 minutes it fails with `input.invalid`
- Given my hold, when somebody else asks, also while I turn it into a booking, then it fails with `allocation.taken`, which does not say
  that it is a hold
- Given a hold that is over or was ended, when somebody asks, then they get the tent at once. When I turn that hold into a booking, or
  one for the second time, it fails with `allocation.hold_expired`, also if the tent is free
- Given another member's hold that I may not see, when I turn it into a booking or end it, then I get `data.not_found`
- Given I may see the holds of others (S-025), when I list them, then each is marked as a hold, with its member, thing and end. Turning
  one into a booking fails with `access.denied`. So does ending one, unless I have the right to that
- Given my agent or my token makes a hold, when I look, then it is mine. Through a share link, nobody can hold: it fails with
  `access.denied`
- Given two servers whose clocks differ by five minutes, when a hold ends, then it ends for both at the same moment

## Limits

- At most 20 things in one action (UCS-02). More gives `input.invalid`.
- 95 of 100 requests are answered within 250 ms, with 1,000 people at once on 1,000 things (Q-UCS-2).
- A period includes its start and not its end, in milliseconds.
- A pool made smaller than what is given out gives out nothing until enough is back.
- Someone who may book can keep things from others by holding them again and again, until somebody with the right to it ends the holds.
- By asking often, also in a dry run, they can find out how many are left and until when, but not who has them.

## Both databases

The same answers. If two requests collide in the database, the framework repeats one.

## Not included

- Repeated bookings, finding a free time, and prices.
- Numbers without gaps, and stopping somebody who changes the database directly.

## Open questions

- The result of Q-UCS-2.
- UCS-02 does not say whose a hold is through a share link. Proposed: links cannot hold, since their users cannot be told apart.
- Nor does it say whether somebody may end another member's hold. Proposed: yes, with a right of its own (S-015.4). Otherwise nobody can
  stop someone who holds everything.

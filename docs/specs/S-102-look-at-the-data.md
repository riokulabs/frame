# S-102: Look at the data

Status: accepted

Decisions used: AUT-01, TEN-01, BEH-01, DEV-01, DAT-13, EVO-13 (Agreed); AUT-14 (Recommended)

## Purpose

Tom builds a help desk. He changed a rule or an action, and wants to know what his tickets look like now. The page of S-092 answers one
request at a time, in the form that programs read. To get from a ticket to its customer, he copies an ID by hand.

While an app runs in development, it has a **screen** that shows its records, and changes none. It is for whoever builds the app.

The first three stories are useful alone. S-102.4 and S-102.5 come later. The example is `ticket` of RFC 1, with a relation to `customer`.

## Stories

### S-102.1: Find a record

As an app developer, I can find a record without writing a request, so that I see at once what my app holds.

Acceptance criteria:

- Given the app runs in development, when I open the link in its window (S-057.5), then what I see first leads to the screen
- Given the app with the plugin `csat`, when I look at the screen, then it names every collection of the app and its plugins, without
  any work of mine
- Given I signed in, when I choose the tickets, then I see the 25 newest that I may read, with their fields, and can go on to older ones
- Given I give one field, one comparison and a value, when I look for tickets, then I get those that S-050.1 gives for this question
- Given I choose the tickets and give an ID, when I look for it, then this ticket opens. For an ID that nobody has, and for one that I may not
  see, the screen says `data.not_found`
- Given I look for a number and write `abc`, when I send it, then I see `input.invalid` beside the field, and what I wrote is still there
- Given I may read no ticket at all, or am not signed in, when I choose the tickets, then I see the error that a program with my rights gets
- Given the app does not answer, when I look for something, then the screen says so, and shows no records

### S-102.2: Follow its links

As an app developer, I can go from a record to those that belong to it, so that I need not copy an ID.

Acceptance criteria:

- Given a ticket, when I open it, then I see all its fields with their values, also those that a plugin added. An empty field says that it is
  empty, and one that I may not read says that instead
- Given a ticket with a customer, when I open the ticket and then its customer, then I see the customer, and can go back. The same holds for each
  record of a relation to several (S-054)
- Given a customer with 40 tickets, when I open the customer, then a link leads to these tickets, 25 at a time. That holds for each
  relation that points to customers
- Given a customer whom I may not see, or who was deleted, when I open their ticket, then the customer is marked as unavailable, and there is no
  link
- Given I changed a ticket elsewhere, when I load the screen again, then the same ticket is open, with its new values
- Given a subject `<script>alert(1)</script>`, or an address of a picture or page, when the screen shows it, then it is there as text. Nothing runs, and
  nothing is loaded from there
- Given a record that holds a secret, when I open it, then its value is not there

### S-102.3: Change nothing, and stay closed

As an operator, I know that this screen does not exist in my real app, so that nobody finds a way to my records there.

Acceptance criteria:

- Given anything that can be done on the screen, when it is done, then no action runs, and no record changes
- Given the app runs in production, or as `test` (S-057), when anybody asks for the screen, also an owner, then they get the answer for an address
  that does not exist. No setting opens it
- Given the app runs in development, when somebody without the link asks for the screen, then they learn only whether the app is ready (S-057.5). With
  a sign-in and without the link, they get the answer for an address that does not exist
- Given a page of another website is open in my browser, when it tries to read the screen or to show it inside itself, then it gets nothing

### S-102.4: Look as another person

As an app developer, I can see the records as Ana sees them, so that I know whether my rules are right.

Acceptance criteria:

- Given Ana may read the tickets of Red, when I choose her among the members of the workspace, then lists, records and links hold what she gets when
  she asks herself. The screen names her all the time
- Given 3 tickets fit, and Ana may see none of them, when I look as Ana, then the screen says that 3 are hidden, and names the rules, as S-092.4 does.
  The same holds when I look as myself
- Given I look as Ana, when anything else is asked in my browser, such as on the page of S-092, then it is still asked as me. No sign-in of Ana
  begins, and none is noted
- Given Ana was removed from the workspace meanwhile, when I look for something as her, then the screen says so, and shows no record

### S-102.5: See what changed

As an app developer, I can see what an action did, so that I need not compare records by hand.

Acceptance criteria:

- Given a ticket was changed twice, when I open it, then I can see its history, the newest entry first, with what S-049.4 gives me
- Given I ran an action that changed a ticket and made a message, when I ask for the last changes, then I see one entry for this action with both
  records and what is different in each. There are the last 25 actions that changed something, the newest first
- Given an action changed a ticket that I may not read, when I ask for the last changes, then nothing of this ticket is there. An action of which
  nothing is left is not among the 25
- Given a deleted ticket, when I ask for the last changes, then the deletion is there, by the rules of S-049.4

## Limits

- **The rules of the app hold.** The screen shows what a program with the same rights would get, in the same workspace (S-024.3, S-025). The one
  exception are the numbers and rules of S-092.4.
- **What stands for a record** in a link is its first `string` field, in the order of the schema, that has a value and may be read. Without one, it is
  the ID.
- **In a list,** a value of more than 100 characters is cut and marked as cut. The opened record has all of it. Of a file (S-058), only name and size
  are shown.
- **One comparison** in a question. Whoever needs more asks on the page of S-092. All limits of S-050 hold too.
- **It shows how things were** when it asked, and does not follow changes by itself.
- **Without internet and without a mouse,** all of it works. It loads nothing from another computer, and sends nothing to one.
- 25 is from S-050. 100 characters and the last 25 actions are set here.

## Both databases

The same.

## Not included

- Adding, changing and deleting records: the page of S-092 does that by request.
- The admin, for people who work with the records every day. Production, also for reading only.
- Changing the schema, roles or settings, and adding something of one's own to the screen.
- Records in the trash, other than in S-102.5, and records of several workspaces together.

## Open questions

None.

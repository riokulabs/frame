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
- Given the app with the plugin `csat`, when I look at the screen, then it names every collection of the app and its plugins, and the
  members (`core.member`), without any work of mine
- Given I am a member of Acme and Birch, when I open the screen, then I choose one of the two, and the screen names it all the time. With only one,
  that one is taken. For any other workspace, I get `workspace.not_found` (S-024.3)
- Given I signed in, when I choose the tickets, then I see the 25 newest that I may read, with their fields, and can go on to older ones
- Given I give up to 3 comparisons, when I look for tickets, then I get those for which all of them hold, as
  S-050.1 says
- Given I look for `drill` anywhere in the subject, and give nothing else, when I send it, then I see `data.query_too_large` (S-050.5), and which
  comparisons can stand beside it. With the customer as a second one, I get the tickets
- Given I choose the tickets and give an ID, when I look for it, then this ticket opens. For an ID that nobody has, and for one that I may not
  see, the screen says `data.not_found`
- Given I look for a number and write `abc`, when I send it, then I see `input.invalid` beside the field, and what I wrote is still there
- Given I may read no ticket at all, or am not signed in, when I choose the tickets, then I see what a program with my rights gets, also
  its error
- Given the app does not answer, when I look for something, then the screen says so, and shows no records

### S-102.2: Follow its links

As an app developer, I can go from a record to those that belong to it, so that I need not copy an ID.

Acceptance criteria:

- Given a ticket, when I open it, then I see all its fields with their values, also those that a plugin added. An empty field, a text
  without a character, and a field that I may not read can be told apart
- Given a ticket with a customer, when I open the ticket and then its customer, then I see the customer, and can go back. The same holds for each
  record of a relation to several (S-054)
- Given a customer with 40 tickets, when I open the customer, then a link leads to these tickets, 25 at a time. That holds for each
  relation that points to customers
- Given a customer whom I may not see, or who was deleted, when I open their ticket, then the customer is marked as unavailable, and there is no
  link
- Given I changed a ticket elsewhere, when I load the screen again, then the same ticket is open, with its new values
- Given any text that somebody wrote, such as `<script>alert(1)</script>` or the address of a picture, when the screen shows it, then it is there as
  text. Nothing runs, and nothing is loaded from there. That holds for values, also old ones, and for the names of members, files and linked records
- Given a record that holds a secret, when I open it, then its value is not there

### S-102.3: Change nothing, and stay closed

As an operator, I know that this screen does not exist in my real app, so that nobody finds a way to my records there.

Acceptance criteria:

- Given anything that can be done on the screen, when it is done, then no action runs, and no record changes
- Given the app runs in production, or as `test` (S-057), when anybody asks for the screen, or for anything that only the screen can ask, also an
  owner, then they get the answer for an address that does not exist. No setting opens it
- Given the app runs in development, when somebody without the link asks for the screen, then they learn only whether the app is ready (S-057.5). With
  a sign-in and without the link, they get the answer for an address that does not exist
- Given a program asks with a sign-in or a token, also in development, when it tries to look as Ana, or to hear what is hidden (S-102.4), then it gets
  only what its own rights give
- Given a page of another website is open in my browser, when it tries to read the screen, to show it inside itself, or to ask what only the
  screen can ask, then it gets nothing

### S-102.4: Look as another person

As an app developer, I can see the records as Ana sees them, so that I know whether my rules are right.

Acceptance criteria:

- Given I opened the link and signed in, when I choose Ana among all members of the workspace, then everything on the screen is what she gets when she
  asks herself: lists, records, links, history and last changes. That holds whatever my roles are, also for what I may not read myself
- Given I look as Ana, when I look at any part of the screen, then it names her, with her ID, since two members can have the same name. When I choose
  another workspace, I look as myself again
- Given I opened the link and did not sign in, when I try to look as Ana, then I see the error that a program without a sign-in gets
- Given 3 tickets fit, and Ana may see none of them, when I ask for the list as Ana, then the screen says that 3 are hidden, and names the rules, as
  S-092.4 does for a list. The same holds when I look as myself
- Given the ID of a ticket that is hidden from Ana, when I look for it as Ana, then it is `data.not_found`, as in S-102.1. A hidden customer stays
  "unavailable" (S-102.2), and of a relation to several I hear only that there are others (S-054.3)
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

- **The rules of the app hold.** The screen shows what a program with the same rights would get, in the same workspace (S-024.3, S-025).
- **S-102.4 is an exception** to S-025 and S-042.3, for two things: the records that another member may read, and for a list, the number and the rules of
  what is hidden. It holds only on this screen and only in development: whoever has the link also has the files of the app and its database.
- **What stands for a record** in a link is the field that its collection names as `title`. If there is none, or it is empty or may not be read, it is
  the ID.
- **In a list,** a value of more than 100 characters is cut and marked as cut. The opened record has all of it. Of a file (S-058), only name and size
  are shown.
- **More than 3 comparisons,** or another way to join them: on the page of S-092. All limits of S-050 hold too.
- **What I looked for** never stands in the address of the screen, and so not in the history of the browser or a log (S-057.4).
- **An action that called another** is one entry in the last changes. The history of a record has one for each of them (S-049.4).
- **It shows how things were** when it asked, and does not follow changes by itself.
- **Without internet and without a mouse,** all of it works. It loads nothing from another computer, and sends nothing to one.
- 25 is from S-050. 3 comparisons, 100 characters and the last 25 actions are set here.

## Both databases

The same.

## Not included

- Adding, changing and deleting records: the page of S-092 does that by request.
- The admin, for people who work with the records every day. Production, also for reading only.
- Changing the schema, roles or settings, and adding something of one's own to the screen.
- Records in the trash, other than in S-102.5, and records of several workspaces together.

## Open questions

None.

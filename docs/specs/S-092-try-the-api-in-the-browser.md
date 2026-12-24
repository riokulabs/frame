# S-092: Try the API in the browser

Status: accepted

Decisions used: CON-01, CON-02, AUT-01, TEN-01, BEH-01, DEV-01, AUT-14

## Purpose

Tom's new app runs. Now he wants to make a ticket and see it. The app describes itself for programs (S-043), but no person can read that with
ease, and to ask anything he has to put a request together by hand.

While an app runs in development, it has a **page** that shows what can be asked over REST, and asks it. It is for whoever builds the app, or
a program for it. The example is `ticket` of RFC 1.

## Stories

### S-092.1: See what can be asked

As an app developer, I can read what my app offers, so that I need not guess an address or a field.

Acceptance criteria:

- Given the app runs in development, when I open the link in its window (S-057.5), then what I see first leads to the page
- Given the app with the plugin `csat`, when I look at the page, then it has all that the description of S-043.1 has, and nothing else: each
  action and each reading, with its fields, their types and limits, and each error that can come with what to do about it
- Given I added a field and the app began anew, when I load the page again, then the field is there
- Given a computer without internet, when I open the page, then all of it works. It loads nothing from another computer, and sends nothing to one

### S-092.2: Make a ticket and see it

As an app developer, I can fill in and send a request, so that I see my app work before I have written a program.

Acceptance criteria:

- Given I signed in on the page, when I fill in the fields of a new ticket and send it, then the ticket is saved, and the page shows the whole
  answer with its status. When I then ask for the tickets, it is among them
- Given I left out `subject`, or wrote text in place of a number, when I send it, then it goes to the app as I wrote it, and the page shows
  the error of the app beside the field. The page itself refuses nothing that the app would accept
- Given I am not signed in, when I send a request, then it is asked as by anybody without a sign-in. The page says for whom it asks, before and after
- Given my roles do not allow an action, when I send it, then I get the same error as any program with my rights, and nothing is saved
- Given I press "Send" twice, when both arrive, then there is one ticket (S-051.2)
- Given the app does not answer, when I send a request, then the page says so, and what I filled in is still there
- Given a ticket whose subject is `<script>alert(1)</script>`, when the page shows it, then it is there as text, and nothing runs

### S-092.3: Take it into my program

As an app developer, I can copy what I tried, so that my own program begins with something that works.

Acceptance criteria:

- Given I sent a request, when I copy it, then I have one command for a terminal, with the address, all that must stand in the request, and the input
- Given I put a token (S-061) of a member with the same rights in the marked place, when I run the command, then it asks the same as the page did
- Given I was signed in, when I copy a request, then neither my sign-in nor the link of S-057.5 is in it. The place for the token is marked,
  and a text beside it says how to get one
- Given an input with quotes, a line break or `$(date)`, when I run the copied command, then the app gets exactly this text, and my terminal
  runs nothing of it

### S-092.4: Learn why nothing came

As an app developer, I am told why a list is empty, so that I do not look for a mistake in the wrong place.

Acceptance criteria:

- Given no ticket is in the workspace, when I ask for the tickets on the page, then it says that there is none yet
- Given 5 tickets, of which my filter fits none, when I ask, then the page says that there are 5, and that the filter leaves none
- Given 3 tickets fit my question, and my roles show me none of them, when I ask, then the page says that 3 are hidden, and names my roles and
  each restriction that hides one. If I see 2 and 3 are hidden, it says that too
- Given both hold, when I ask, then the page names both: first how many my filter leaves, then how many of these are hidden
- Given I ask for one ticket by its ID and get `data.not_found`, when I look at the page, then it says whether nobody has this ID or I may not
  see it
- Given anything is hidden, when the page says so, then it shows only the number and the rules, never a value or an ID that I did not ask for
- Given a ticket of another workspace, when I ask for it, then the page says the same as for an ID that nobody has
- Given the same questions come from a program, also in development, when it gets the answer, then nothing of this is in it: it is the answer
  that production gives

### S-092.5: Stay closed to strangers

As an operator, I know that this page is not in my real app, so that it helps nobody to get in.

Acceptance criteria:

- Given the app runs in production, or as `test` (S-057), when anybody asks for the page or for a reason of S-092.4, then they get the answer for an
  address that does not exist, also an owner. No setting opens it
- Given the app runs in development, when somebody without the link asks for the page, then they learn only whether the app is ready (S-057.5)
- Given a page of another website is open in my browser, when it tries to send a request through this page, to show it inside itself, or to read
  a reason of S-092.4, then it gets nothing, and nothing is saved

## Limits

- **What I send is real:** a ticket that I delete here is gone. The page says so.
- **The page shows the description to whoever opened the link,** also without a sign-in: they have the files of the app. Asking for the
  description itself stays as in S-043.1.
- **The reasons of S-092.4 are an exception** to S-024, S-025 and S-042.3, by which nobody hears of a record that they may not see. It holds only on
  this page and the screen of S-102, and only in development: whoever has the link also has the files of the app and its database. Everywhere
  else those specs hold.
- **A reason needs the right to the collection.** Without any grant for it, the answer is `access.denied`, and the page names the right that is
  missing, and no number.
- **Numbers of S-092.4** stop at 1,000: from there the page says "more than 1,000".
- **What a role hides in a record,** such as a field, the page names too, without its value.
- **What I filled in** is kept until I close or reload the page, and nowhere else.
- What S-043 and S-050 limit holds here too, such as the size of a list.

## Both databases

The same.

## Not included

- The page in production, also for somebody who writes a program for a real app: they get the description (S-043.1).
- Working with records every day, and a screen for it. A screen to look at them while the app is built: S-102.
- Trying a change without saving it, sending files, and asking with a token on the page.
- Examples in other languages than the one command.
- Ways to ask that are not REST.

## Open questions

None.

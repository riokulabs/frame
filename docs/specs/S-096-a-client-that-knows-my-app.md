# S-096: A client that knows my app

Status: accepted

Decisions used: DEV-05, DEV-07, CON-01, CON-02, DAT-06, BEH-01, AUT-01, IDN-05

## Purpose

Tom builds a page of his own for the customers of his help desk: a list of tickets, and a form for a new one. Today he writes each request by
hand, and each field a second time. When a field gets another name, the app is right, the page is wrong, and nobody tells him.

The **client** is a small part that Tom takes into his page. It sends the requests for him. The **types of the app** are a file made from the
model, by which his editor knows every field and action. The example is `ticket` of RFC 1. Mia is a customer who uses the page.

## Stories

### S-096.1: Be told before my customers are

As an app developer, I see in the editor what my app has, so that a wrong name never gets to a customer.

Acceptance criteria:

- Given the types of the app, when I write a page, then the editor offers the collections, fields and actions, also those of plugins, and for a
  state or an option the values that it can have
- Given I write `subjct` in a new ticket, a change, a question or a list of fields to get, when the page is compiled, then that is an error in
  this place. The same holds for text in place of a number, and for a required field that I left out
- Given `subject` became `title` and the types were made again, when the page is compiled, then each place that says `subject` is an error
- Given a field that Mia's roles may hide, when I use it, then its type says that it may be missing. For a related record, it says that it
  may be unavailable
- Given an action that I keep off REST, when I look for it, then it is not offered

### S-096.2: Keep people signed in

As an app developer, I can let people sign in on my page, so that I never handle a secret of theirs.

Acceptance criteria:

- Given Mia signed in on my page, when she loads it again, then she still is, and no code in the page can read what proves it
- Given her sign-in ended, when the page asks for something, then I get `auth.required` in one place for all requests, and what she typed is still
  there
- Given Mia signs out, when the page asks for tickets, then it asks as nobody
- Given a program on a server, when I give the client a token (S-061), then it asks with that. In a browser it refuses one before anything is
  sent, with `client.token_in_browser`: everybody can read what is in a page

### S-096.3: Send it, and it happens once

As an app developer, I can rely on it that a broken line makes no second ticket, so that I need not think of it in each form.

Acceptance criteria:

- Given Mia sends a ticket and the answer gets lost, when the client asks again by itself, then there is one ticket, and I get the answer
  as if nothing had been wrong
- Given she presses "Send" twice, when the second comes before the first is answered, then there is one ticket, and both get the same answer
- Given no answer of the app comes, or it is `system.busy`, when the request only reads or has a repeat key, then the client sends it again up to
  3 times. An answer that is not from the app, such as a page of a proxy, counts as none
- Given `request.in_progress`, when it comes, then the client asks again with the same key until it has the answer, for up to 30 seconds. These do
  not count as tries. Any other refusal is never sent again by itself
- Given all of this brought no answer, when the client gives up, then a change fails with `system.outcome_unknown`, and what only reads with
  `client.no_answer`. It never says that nothing was saved if it does not know.
  If the last answer was `system.busy`, I get that
- Given a change ended with `system.outcome_unknown`, when Mia sends the same again from the same page, then it has the same repeat key, and
  there is one ticket
- Given I ask to stop a request, when it is stopped, then it is not sent again

### S-096.4: Never overwrite what somebody else wrote

As an app developer, I need not remember to say which state of a record I saw, so that two people never lose each other's work.

Acceptance criteria:

- Given I read a ticket and change it with what I read, when nobody changed it in between, then it is saved
- Given Ben replaced a value in between, when I send it, then I get `data.version_conflict`, Ben's change is there, and the client does not try
  again by itself
- Given I want to replace a value and give only the ID, when the page is compiled, then that is an error
- Given I add a tag, which replaces nothing, when I give only the ID, then it is saved

### S-096.5: Show what is wrong, and all there is

As an app developer, I can show a refusal beside its field and go through a long list, so that I write neither for each page anew.

Acceptance criteria:

- Given Mia left out the subject and wrote a text that is too long, when the app refuses it, then I get the code, and for each of the two the
  field and what is expected. No value that she typed is repeated in it
- Given a code that is newer than my page, when it comes, then I get it like any other
- Given a refusal in which the app names a time to wait, when I get it, then I get this time too
- Given the app got a field that my page does not know, when an answer has it, then the page works as before
- Given 450 tickets, when I go through all of them, then I get each once, as S-050.2 says, and the client asks for the next page only when I
  get there. If I stop after 10, it asks for no more
- Given an answer that does not come from the app, when the client gives up (S-096.3), then nothing of that answer is in the error

## Limits

- **It can do what every program can do** over REST with the same sign-in, and no more (S-043.2). A right that is missing is refused by the app and
  not by the client.
- **The page and the app** stand at the same address, or the app allows that of the page (S-043.2).
- **Its size:** no number yet. It is measured before the first release, and then stands here. It does not grow with the app: one with 100
  collections adds as many bytes to the page as one with a single one.
- **What the page gives away:** the types are gone once the page is made. In it are only the names that I wrote there.
- **Making the types** needs the files of the app, and neither a database nor an app that runs. A page in another project gets the file.
- **3 tries and 30 seconds** are starting values. I can set less, also none.
- **Once means as long as the page is open.** If Mia loads it again and sends the form once more, there are two.
- It writes nothing to the log of the browser that holds a value.

## Both databases

The same.

## Not included

- Ready-made pages and forms, and anything for one way of building pages.
- Programs in other languages: they use the description (S-043.1).
- Changes that appear by themselves, sending files, and working without a line.
- A warning while the page runs that its types are older than the app.
- Publishing the client as a package.

## Open questions

None.

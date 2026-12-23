# S-091: Look without signing in

Status: accepted

Decisions used: AUT-01, AUT-02, CON-01 (Agreed); AUT-08 (Recommended)

## Purpose

Vera looks for a tent on the website of a rental shop. She has no account. Every request without a sign-in is
refused, so Tom, who builds the website, would have to put a secret into his page, where everybody can read it.

A **visitor** is whoever sends a request without a sign-in and without a token. Two people decide what visitors see. Tom names the
collection, its records and each field in the app. Olga, the **operator**, who runs the app, allows the collection by its name
(S-057.6). Visitors read, and do nothing else.

This holds for an app with one workspace. In the examples, `tent` is open to visitors with `name` and `price`, for tents that are for
rent. `rentedBy` and `purchasePrice` are not open.

## Stories

### S-091.1: See what is meant for everybody

As a visitor, I can read what the shop shows to everybody, so that I can choose before I have an account.

Acceptance criteria:

- Given `tent` is open, when Vera asks for a tent that is for rent, or for a list, a count or the next page, then she gets exactly the
  open fields of exactly these tents, and the ID of each. A count counts no other tent
- Given she filters or sorts by open fields, when she asks, then it works as for a member
- Given she tries to create, change, delete or restore a record, runs an action of the app or a plugin, or asks for the history or for
  deleted records, when the request arrives, then it fails with `auth.required`, and nothing has run
- Given Ana is signed in and no member, or was suspended or removed, when she asks for something open, then she gets what Vera gets
- Given the same Ana, when she asks for anything else, such as a closed collection, one that does not exist or an action, then it fails with
  `workspace.not_found`, as without this spec (S-024). It is not `auth.required`: she is signed in, and doing so again would not help
- Given a member may see less of the tents than Vera, when they ask, then they see at least what Vera sees
- Given a token, or an agent of a member, when it asks for a tent, then only its own rights count, as before. A program that wants what is
  open to everybody asks without a token
- Given a member could ask a question before `tent` was opened, when they ask it afterwards, then it still works, with at least the
  same records and fields

### S-091.2: Learn nothing about the rest

As a member, I can trust that visitors see only what was opened, so that nobody outside learns who rents what.

Acceptance criteria:

- Given a collection that is not open, or one that does not exist, when Vera asks for it, then both give the same `auth.required`,
  whatever else is wrong with her question
- Given a tent that is not for rent, when she asks for it by its ID, then the answer is that for an ID that nobody has
- Given she names `rentedBy` in any part of a question, when it arrives, then the answer is that for a field that does not exist. No
  answer to her ever names a field that is not open
- Given the version of a tent, when it was made and changed, and by whom, when Vera reads it, then none of these is there, unless Tom
  opened it by name. Otherwise a rising version would tell when a tent is rented
- Given an open relation, when it points to nothing, or to a record that she may not see, then both look the same to her, also in a
  filter, in the order and in a count
- Given a restriction holds for `tent`, when Vera asks, then it holds for her too. One that compares with the member lets her see nothing

### S-091.3: Open only what I name

As an app developer, I can name what visitors see, so that nothing is ever open by accident.

Acceptance criteria:

- Given I open a collection, when I do not say which records, name no field, or say "all fields", then the app does not start, and the
  error names the collection. "Every record" can be said, in words of its own
- Given a collection or a field that the app did not name for visitors, also a new one, when they ask, then it is closed. A plugin can
  open nothing, also not what is its own. The app can open a collection that a plugin brought, by naming it
- Given I open a collection of the framework, such as the members, or a field that holds a secret, when the app starts, then it fails and
  names it
- Given I open a field that is personal, or does not say whether it is, when the app starts or is checked, then a warning names it
- Given Vera gets nothing, when I look in the log in development, then it says why: not opened, not allowed, or no record fits. Her
  answer never says it

### S-091.4: Allow it, see it, and close it

As an operator, I can see and end what is open to everybody, so that it is my decision and not an oversight.

Acceptance criteria:

- Given Tom opened `tent` and I did not allow it, when the app starts in production, then it starts, `tent` is closed, and the log says
  what is missing
- Given the same in development, when it starts, then `tent` is open, and a line names it, its open fields and what
  production will ask for
- Given `tent` is open, when the app starts, or I ask for its state, then I see the collection **and its open fields**. So I notice when
  a release opens one more
- Given I take the yes away, when no process with the old settings runs any more, then every visitor gets `auth.required` for `tent`
- Given more than one workspace is allowed (S-028.3) and a collection is open, when the app starts, then it does not, and names the
  setting: no customer has agreed that their records are shown

### S-091.5: Work on while many look

As a member, I can work while thousands of visitors look, so that a good day for the shop is no bad day for me.

Acceptance criteria:

- Given visitors use all the places that they may have together, when one more asks, then they get `system.busy`. A member who asks at that
  moment gets a place as if there were no visitors
- Given a visitor's question is larger or takes longer than visitors may ask, when it arrives or runs, then it ends with an error, and its
  place is free
- Given the limit for visitors is not built yet, when the app runs in production, then nothing is open to visitors, and the log says so.
  In development it is
- Given Ana's sign-in has ended, or her token is wrong, when she asks for a tent, then she gets the error for that, and is never treated
  as a visitor. After signing out she is one

## Limits

- **All visitors together** have at most a fixed part of the places of a server, as in S-056.2. How large it is, and how long a question
  of a visitor may take, comes with the design. It is less than for a member. One visitor with slow questions can keep other visitors
  out, but no member.
- **In development** the app answers only on its own computer, and only a browser that opened the link of the start. So what is open
  there without a yes is open to nobody outside. Whatever does not clearly say that it is for development counts as production.
- **An ID says when its record was made,** and a list without an order comes in that order. That cannot be hidden, and the guide says so.
- **A record that comes and goes tells something.** If only free tents are open, everybody can see when one is rented.
- **Closing takes nothing back:** what was open may have been copied.
- **The description of the app, and pages of other websites,** stay as closed as before. Each has a yes of its own (S-057.6).

## Both databases

No difference.

## Not included

- Visitors who send something, such as an order or a contact form.
- A link that shows one record to whoever has it.
- Apps with several workspaces: each workspace would have to agree.
- Files (S-058 has public pictures), live changes, exports, and other protocols than REST.
- Drafts: visitors see only what is published, also when a collection gets drafts later (S-062).
- Search engines, and keeping answers to be faster: no program on the way may keep one.

## Open questions

None.

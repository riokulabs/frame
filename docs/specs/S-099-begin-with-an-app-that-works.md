# S-099: Begin with an app that does something

Status: accepted

**One part waits:** the starter "help desk" becomes the product of [S-108](./S-108-send-invoices-for-many-companies.md). Nobody builds that starter before this page says so in full. "Empty" does not wait.

Decisions used: DEV-01 (Agreed); DEV-03, UCS-01 (Recommended)

## Purpose

Tom made his first app a minute ago. It has one small example, which shows how to begin and not what is possible. For who may see what, for
a state that locks and for an action of his own, he reads three guides. Eva knows what she wants to build. An app full of tickets would
only be in her way.

So a new app begins as one of two **starters**: **empty**, with one small example, or **help desk**, which already does something.
What S-032.5 says about a new app holds for both.

## Stories

### S-099.1: Choose how to begin

As an app developer, I can choose what my new app begins with, so that I neither start from nothing nor clean up first.

Acceptance criteria:

- Given I name no starter, when I create an app, then it is "empty", nobody asks me a question. A line says that "empty" has one
  small example that I can delete, and that there is "help desk"
- Given I name one that does not exist, when I create an app, then the command ends with 2 and names those that do. No folder is made
- Given either starter, when I run only the commands that were printed, then the app runs, within the times of S-032.5
- Given creating a help desk was stopped halfway, when I create an "empty" one there, then it has nothing of the help desk
- Given the app is made, when I look for the choice later, then it is nowhere: nothing in the app depends on it

### S-099.2: See what is possible

As an app developer, I can look at a small help desk as two people, so that I understand the rules before I write one.

Acceptance criteria:

- Given the help desk runs in development, when Ana, who works there, and Tom, a customer, each ask for the tickets, then she sees all of
  them, and he only his own, without their priority
- Given I wonder why, when I follow the README of the app, then it names the file for each of these: what a ticket is, who may see it, when
  it is locked, and the action that is written in code
- Given Tom asks for a ticket of somebody else, or tries to close one, when he does, then he is refused, and the README says by which rule
- Given Ana closed a ticket, when she changes it, then it fails with `data.locked`
- Given I change the rule for customers in its file and start the app again, when Tom asks, then the answer is another one

### S-099.3: Make it mine

As an app developer, I can change or delete each part, so that the example becomes my own app.

Acceptance criteria:

- Given the help desk, when I delete one of its parts as its README says, then the app starts, and all that is left works.
  The tables follow as after any other change (S-023)
- Given I delete a part that another one needs, when the app is checked, then the error names the place that still uses it (S-011)
- Given I look through the files, when I search for anything that only the framework's own apps may use, then there is nothing
- Given a new version of the framework, when I update, then no file that came from the starter is changed. What the framework itself asks
  for is in S-076

### S-099.4: Stay safe with it

As an operator, I can take an app that began as a help desk into production, so that an example never becomes a hole.

Acceptance criteria:

- Given the help desk in production for the first time, when it starts, then no made-up person and no made-up record is there, and nobody can
  sign in as Ana or Tom
- Given both starters, when I compare what they allow, then the help desk opens nothing to strangers that "empty" keeps closed: no sign-up,
  no page of another address, no description of the app
- Given two apps from one starter, when I compare them, then no password and no key is the same

### S-099.5: Trust that it works today

As an app developer, I can rely on the starter to fit the version that I have, so that my first evening does not end with an error of others.

Acceptance criteria:

- Given a release of the framework, when it is made, then both starters were created with it, started with only the printed commands, and
  used as in S-099.2, on both databases. If one fails, there is no release
- Given the guides, when they show a help desk, then its files are those of the starter. If one differs, the check fails

## Limits

- **A starter is copied once.** It cannot be added to an app that exists, and a better one later does not reach apps that were made before.
- **The same help desk everywhere:** the guides, the starter and our own tests use one. So it stays small: two collections, two roles, one
  action in code.
- **A third starter** can come without a change to these two or to how one is chosen.
- **The help desk is an example** and no product: it sends no mail to customers and has no screens.

## Both databases

The same starters and answers.

## Not included

- How sample records and people get into an app in development, and stay out of production. That is a spec of its own. "Empty" has a
  few records of its example. The help desk needs people with different rights: Ana, Tom, one customer, and a ticket of each.
- More starters, such as a rental desk or a product for companies.
- Starters made by others.
- Screens.

## Open questions

None.

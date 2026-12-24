# S-103: See what the app is doing

Status: accepted

Decisions used: DEV-01, CON-16 (Agreed); DEV-03, OPS-06, OPS-07 (Recommended)

## Purpose

Tom starts his help desk, sends a request, and wants to know what happened. His AI assistant sees only what the app writes. Later Olga, the
**operator**, runs the app for customers, and one of them reads her a number from the screen.

S-057 settles what is recorded when something fails, and what may never be recorded. This spec adds what is missing: what stands in the
**window** in which the app was started, and that a program can read it. A real app, tried on 2026-12-24, gives this:

| When                     | What they get                                                                        |
| ------------------------ | ------------------------------------------------------------------------------------ |
| Tom starts the app       | The link and "help-desk is running". No version, database, plugins, or what is off   |
| Tom sends a request      | Nothing, whether it worked or was refused                                            |
| His own action has a bug | The place in his code. The number that is in the answer is not there                 |
| The database is missing  | The reason, once. For 12 minutes nothing showed that the app still tried             |
| It goes away later       | Nothing, although each request fails                                                 |
| A program reads along    | Sentences for people, and no way to get anything else                                |
| Olga looks for a number  | Nothing, although the answer says that whoever runs the app finds the reason with it |

## Stories

### S-103.1: Know what has started

As an app developer, I can read in the window what is running, so that I notice a wrong database before I search for a mistake.

Acceptance criteria:

- Given an app with two plugins runs in development, when it has started, then the window says once: the app with its version, the version of the
  framework, the mode, the kind and version of the database and the name of the target (S-032), each plugin with its version, the
  address, and how long the start took. A version that the app does not have is called "none"
- Given signing up is off, a hook rests, or a risk was allowed by name (S-057.6), when it has started, then each has one line, with the
  setting or plugin that it depends on. If there is none of these, no line speaks of it
- Given nobody is a member yet, when it has started in development, then the window names the next step. With a member, it does not
- Given the app waits for its database, when 60 seconds have passed with the same reason, then the window says it again, and for how long it has
  waited. That repeats every 60 seconds
- Given the app runs in development, when its database goes away, then the window says so once, however many requests fail, and says it again when the database is back, with how long it was
  away
- Given I stop the app, when it stops, then the window says for how many requests it waits, and at the end that it has stopped

### S-103.2: See each request

As an app developer, I can see each request in the window, so that I know whether it arrived and how it ended.

Acceptance criteria:

- Given the app runs in development, when a request ends, then the window has one line for it: the time, the method, what was asked for, who asked,
  the status, the code if it failed, how many milliseconds it took, and its number. The number of a failed request is the one in its answer
- Given a request that opens a ticket, when I read its line, then what was asked for is `ticket.create`. For a list it is the
  collection, and for an address that the app does not have, only that. Who asked is the kind and the ID, or `nobody`
- Given my action throws, when I search the window for the number in the answer, then I find the line of the request and the place in my code. With two
  failures at the same moment, each place has the number of its own request
- Given a request is broken off before it has an answer, when it ends, then its line says so
- Given a tool asks whether the app is ready, when it gets its answer, then there is no line
- Given the window takes nothing for a while, when requests come, then none waits for it. Afterwards it says how many lines are missing

### S-103.3: Let a program read it

As an app developer, I can let a program read all of it, so that an AI assistant need not guess what a sentence means.

Acceptance criteria:

- Given the app is started in development with the option for programs, when it writes, then each line is one JSON object with a time, a level and the
  name of an event, and there is no other line. Every fact of S-103.1 and S-103.2 is in it as a value of its own, except the name of the target
- Given the same, when the app is ready, then one event says so, with the address and the link. If it cannot start, each problem is an event
  with code, place and repair, and the exit code is 1
- Given the app runs in production, when it starts, waits, runs and stops, then it writes in this form without any option
- Given the app runs in production, when a request fails, then the entry of S-057.1 is there, with the number in the answer. When a request succeeds,
  there is no entry for it, with any option

### S-103.4: Keep people's words out of it

As a member, I can rely on it that my words are not in the window, so that nobody finds them in a screenshot.

Acceptance criteria:

- Given Ana saves a record, asks with a filter, signs in, or asks for an address that the app does not have, when I search the lines of S-103.1 to
  S-103.3 for what she typed, then nothing is there, in development too
- Given a password or key of the app, when the app starts, waits, runs or fails, then no part of it is in any line
- Given a line break or an invisible character in the name of the app, a plugin or the database, when it is shown, then it stays inside its line, as
  S-011 says

## Limits

- **The name of the target** is shown only to a person at the terminal. Otherwise the line says that it was left out: a program must not get from here what a command that deletes for
  good asks for (S-032.2).
- **In production,** the entries of the start have no link, no address and no name of the target: many people can read them.
- **The window of development has more,** which is no part of this: the message of an error (S-057.4), and mails that are shown instead of sent.
  Both can hold an address. With the option for programs, they are values of their own event, marked as text that somebody else wrote.
- **A request that is refused early,** before the app knows what it asks for, has its line too.
- **An action that calls another** is one line: that of the request.
- **Jobs,** once there are any, have a line in development like a request, with the number of the request that promised them.
- **The form for people** can change with every release. Whoever wants to rely on it uses the one for programs.
- The 60 seconds are a first value.

## Both databases

The same lines. Only the kind and version of the database differ.

## Not included

- The state, the numbers for tools, and what plugins and the app's own code record: S-057, as it is.
- Each question to the database, and more detail for one request.
- Choosing which events are written, and files or sending. Whoever runs the app does that with the output.

## Open questions

None.

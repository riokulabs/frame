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
- Given nobody owns the app yet, when it has started in development, then the window names a next step that works as the app is set: with signing up off, it is not signing up. If somebody
  has signed up, the step is to make them the owner, also if signing up made them a member already (S-089). Once there is an owner, it names none
- Given somebody develops (S-090), when a saved file starts the app anew, then one line says so and how long it took. Of the lines above, only those come again that changed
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
- Given any request, when I read its line, then what was asked for is one of these: the name of the action, such as `ticket.create`; the collection, for one record or a list; the key of the plugin, for an
  address that a plugin brought; a fixed word for each address of the framework itself, such as signing in or opening the link; or that the app has no such address. It is never the address as it
  came. Who asked is the kind and the ID, or `nobody`
- Given my action throws, when I search the window for the number in the answer, then I find the line of the request and the place in my code. With two
  failures at the same moment, each place has the number of its own request
- Given a request is broken off before it has an answer, when it ends, then its line says so
- Given a tool asks whether the app is ready, when it gets its answer, then there is no line
- Given the window takes nothing for a while, when requests come, then none waits for it. Afterwards it says how many lines are missing

### S-103.3: Let a program read it

As an app developer, I can let a program read all of it, so that an AI assistant need not guess what a sentence means.

Acceptance criteria:

- Given the app is started in development with the option for programs, when it writes, then each line is one JSON object with a time, a level and the
  name of an event, and there is no other line. What the code of the app, a plugin or a package prints is an event of its own then, with the text as a value.
  Every fact of S-103.1 and S-103.2 is in it as a value of its own, except the name of the target
- Given the same, when the app is ready, then one event says so, with the address, and one has the link. If it cannot start, each problem is an event
  with its code, its place, what is wrong and how to repair it, and the exit code is 1
- Given the app runs in production, when it starts, waits, runs and stops, then it writes in this form without any option
- Given the app runs in production, when a request fails, then the entry of S-057.1 is there, with the number in the answer. When a request succeeds,
  there is no entry for it, with any option

### S-103.4: Keep people's words out of it

As a member, I can rely on it that my words are not in the window, so that nobody finds them in a screenshot.

Acceptance criteria:

- Given Ana saves a record, asks with a filter, signs in, or asks for an address that the app does not have, when I search the lines of S-103.1 to
  S-103.3 for what she typed, then nothing is there, in development too. Only the four texts under "Limits" are left out of this search
- Given a password or key of the app, when the app starts, waits, runs or fails, then no part of it is in any line. The link of development stands in the lines of the start alone, never in that of a
  request
- Given a line break or an invisible character in the name of the app, a plugin or the database, when it is shown, then it stays inside its line, as
  S-011 says

## Limits

- **The name of the target** is shown only to a person at the terminal. Otherwise the line says that it was left out: a program must not get from here what a command that deletes for
  good asks for (S-032.2).
- **In production,** the entries of the start have no link, no address and no name of the target: many people can read them.
- **Four texts of development** can hold what a person typed, or let somebody in: the link; the message of an error (S-057.4); a mail that is shown instead of sent, with an address and a code that
  finishes signing up or sets a new password; and what code prints itself. Each stands in the window, and with the option for programs as a value of its own kind of event, so that a program can leave
  it out. No other event has them. That output is the window in another form, and not the log of S-057. Whoever keeps it or passes it on should know this, so the help of the option says it.
- **In production,** none of the four is written by the framework. What code prints itself stays there as it is, beside the lines of S-103.3.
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

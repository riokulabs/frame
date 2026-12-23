# S-051: Run an action

Status: accepted

Decisions used: BEH-01, BEH-02, BEH-19, DAT-07, FND-12, FND-20, CON-16 (Agreed); BEH-06, CON-07, DAT-19, AIN-07 (Recommended)

**One part waits for a test:** giving out scarce things, such as an appointment (UCS-02). Nothing here needs it.

## Purpose

Ana answers a customer and presses "Send" just as her train enters a tunnel. The reply has to be there once, with all that belongs to it, or
not at all.

An action is a definition (S-022) and code. A **hook** is code of a plugin or of the app that joins in: a **before hook** ahead of the
saving, where it may change the input or refuse, an **inside hook** and a **change hook** (when a named field changes) as part of it. A
**repeat key** is a value that the caller sends along, so that asking again is safe. A **dry run** shows what an action would do, and saves
nothing.

In the examples, `ticket.reply` creates a message and calls `ticket.wait`, which changes the status. S-025 says who may do what, and S-049
how records are saved. All of this holds for a person, an agent, a job and a plugin.

## Stories

### S-051.1: All of it, or nothing

As a member, I can rely on an action being done as a whole, so that I never have to look for what is missing.

Acceptance criteria:

- Given Ana replies, when anything fails before the end, also in a hook or a called action, then no message, status, history, event or job of
  it is there. When it succeeds, all of them are
- Given `ticket.reply` calls `ticket.wait` and that fails, when the code catches the error and goes on, then the whole reply fails with
  that error
- Given a mail follows from the reply, when the reply is not saved, then no mail goes out
- Given two actions block each other in the database, when one is repeated by itself (S-049.2), then Ana hears nothing of it. What it saves
  is there once, with the same IDs and the same time as in the first try, and its before hooks ran once
- Given Ana's connection breaks after she sent the reply, when the action is running, then it goes on to its end

### S-051.2: Ask again, and it happens once

As a member, I can press "Send" again when I heard nothing, so that the customer gets one reply.

Acceptance criteria:

- Given Ana's reply was saved and the answer got lost, when the same request comes again with its repeat key, then she gets the first answer. No
  code of the action and no hook runs again, so none can refuse now what is saved
- Given the first try is still running, when the same comes again, then it waits for up to 2 seconds and gets that answer, or fails with
  `request.in_progress`. The action never runs beside the first. If both arrive at once, before hooks of the second may run, and save nothing
- Given the first try failed, for whatever reason, when it comes again, then it runs as if it were new
- Given the same key with another input, when it is sent, then it fails with `request.key_reused`
- Given Ana lost the right to reply, when she asks again, then it fails with `access.denied`. The first answer never shows her more of a
  record than she may read now
- Given she presses "Send" twice on a page that comes with the framework, or in an app that uses the client made for it, when both arrive,
  then there is one reply: these send a key by themselves. A program that sends none gets two
- Given a job runs an action and is started again after a crash, when the action was saved before, then it is not done again

### S-051.3: Let others join in, and say no

As an app developer, I can let plugins join in, so that a rule of theirs holds before anything counts.

Acceptance criteria:

- Given a hook refuses, when Ana replies, then it fails with `action.refused`, the ID of the hook and its message, and nothing is saved. If
  several would refuse, she gets the first in their order
- Given Ana names a ticket or any other record that she may not read, when she sends the action or a dry run of it, then she gets the answer for an
  ID that nobody has, and no hook runs. The same holds for an action that is called, with the rights of whoever calls it. While saving, this
  is tested again
- Given a hook has an error, takes too long, or makes the input invalid, when the action runs, then it fails with `action.hook_failed`, which names
  the hook. Why stands only in the report for the operator, without values from the input. A collision in the database is no such error: it is
  repeated as in S-051.1
- Given a before hook that says that it is optional, when it has an error or takes too long, then the action goes on without it, and the
  report says so. If it refuses, that counts
- Given a before hook changes the input, when the action goes on, then the changed input is checked again, and its risk is worked out from that.
  A hook that changes the target, or the version that Ana has seen, has failed
- Given the same app starts again, or its plugins are listed in another order, when an action runs, then its hooks run in the same order
- Given a change hook for `ticket.status`, when the status changes in any way, also in bulk, by an import or by another plugin, then it runs, after
  all inside hooks. It sees the value before if its own role may
  read that field on the ticket as it was, and the value after if it may on the ticket as it is then. Of a value that it may not read, it
  hears only that it changed. A migration that
  fills a field runs no hook (S-027.1)

### S-051.4: Do only what was said

As an app developer, I can trust the description of an action, so that I know what I allow with it.

Acceptance criteria:

- Given the code of `ticket.reply`, or a hook of the app in it, writes a collection or field, calls an action or emits an event that the definition
  does not name, when it runs, then it fails with `action.undeclared`, which names the action and what is missing, and nothing is saved
- Given `ticket.reply` calls `ticket.wait`, when Ana has no right to `ticket.wait`, then the reply fails with `access.denied`, which names it
- Given Ana closes a Red ticket and a plugin moves it to Blue in the same action, when it is saved, then her change is tested by her rights, and
  the plugin's by those of its system role. Both have to be allowed, also a change that a later hook replaces
- Given the ticket is closed already, when Ana closes it, then it fails with `state.not_allowed`, which names those from which one can close it, and the state that it is in only if she may read that field. Nothing is saved. If she
  sent an old version, she gets `data.version_conflict` instead
- Given a restriction does not hold for the ticket as it is at the end, when it is saved, then it fails with `access.restricted`, whoever caused it
- Given the ticket is in Blue at the end, when Ana gets the answer, then it says that it worked, and holds no value of the ticket
- Given actions call each other, when the ninth level is reached, then it fails with `action.too_deep`. Change hooks that set off others
  count too
- Given the code of an action has an error, when it runs, then Ana gets `action.failed` with a number to ask about. Its text stands
  only in the report

### S-051.5: See it before I do it

As a member, I can see what an action would do, so that I decide knowing it.

Acceptance criteria:

- Given Ana asks for a dry run of her reply, when she gets it, then she sees the records that would be added, changed and deleted, with
  old and new values, their versions, and the events and jobs that would follow. Afterwards nothing is different, and her repeat key is not used up
- Given the reply would fail, when she asks for a dry run, then she gets the same error
- Given it would change something that she may not read, or an event or a job is about such a record or holds such a value, when she sees the
  result, then this is left out. The result says that there may be more whenever the action, with all that it sets off, can touch something that she may not read,
  whether it does or not. That goes by what the action and its hooks state and by her rights, never by the data. An event or a job shows its name and its
  record, and one that is about no record counts as something that she may not read
- Given the action would let her read a ticket that she may not read now, such as by giving it to her, when she asks for a dry run, then nothing of that ticket is shown:
  for a record that exists, she has to be allowed to read it both as it is now and as it would be
- Given anything would follow outside the app, such as a mail, when she sees the result, then it says only that nothing outside was tried. It
  says so for every action, whether or not something would follow
- Given the ticket changes after the dry run, when she does it with the version that she saw there, then it fails with `data.version_conflict`

## Limits

- **Numbers,** proposed by the design plan, and a test may change them:

  | What                                                        | Number                                        |
  | ----------------------------------------------------------- | --------------------------------------------- |
  | Repeats after a collision, then `system.busy`               | 3                                             |
  | Time for one before hook                                    | 2 seconds                                     |
  | Time for an inside or change hook, and for all of an action | 250 milliseconds, 1 second                    |
  | Records for one action, with all that it calls              | 500 (S-049), also in a dry run                |
  | Time for all before hooks and the action together           | 5 seconds, repeats after a collision included |
  | Levels of actions that call actions                         | 8                                             |
  | How long a repeat key counts                                | 24 hours                                      |

- **If several errors apply,** the first of these comes: those with `auth.` that say who asks (S-042), `workspace.not_found`, `workspace.suspended` (S-040), the limits of S-056, `request.invalid` and `request.too_large` (S-043), `action.unknown`, `access.person_only`, `auth.missing_scope`, `access.denied` for the action, `auth.step_up_required`, `input.invalid`,
  `request.key_reused`, `request.in_progress`, `data.not_found` for what the caller names, those of before hooks, and then the order of S-049. After these come `action.refused` and `action.hook_failed` of the other hooks. An error of the code itself comes when it happens.
- **An action that takes longer** than its time fails with `action.too_slow`, nothing is saved, and the database no longer works on it.
- **A repeat key** counts for one workspace, one caller and one action. S-043 says who is one caller, and what holds for a secret in the answer.
- **The order of hooks:** a hook may say that it comes before or after another one. Otherwise their IDs decide.
- **A refusal tells something:** whoever may run the transitions of a ticket and not read its state can find the state out by trying them, also in a dry run. The same holds for a field that a transition
  needs and that is empty. An app that has to hide a state gives that person no right to its transitions.
- **A dry run is no promise.** It does not find a collision that comes later, and running numbers may have a gap after it. It needs the same
  rights as the action, and counts like it for every limit.
- **An event or job may arrive twice** (BEH-02), but never for something that was not saved.
- **What this does not stop:** code that calls another system by itself while it runs, also in a dry run, or that keeps the whole program busy.
  Plugins are trusted code (FND-05).
- **The message of a hook** is shown as text, with the name of its plugin. If its author puts a value into it that Ana may not read, she sees
  it: a hook may read more than she does.

## Both databases

No difference in results and errors. Which of two colliding actions is repeated may differ.

## Not included

- What somebody hears when the app does not know whether it was saved, because the database failed (S-052).
- Waiting for a person's yes, and what a `forbidden` risk stops.
- Many records at once (S-063), larger work in portions, and work across several systems.
- Letting a definition say that it has no dry run, or that a key counts longer. So every action has a dry run.
- How a plugin states its hooks (RFC 5), and how a program asks for a dry run.

## Open questions

None.

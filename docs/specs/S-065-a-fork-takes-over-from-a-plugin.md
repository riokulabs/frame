# S-065: A fork takes over from a plugin

Status: accepted

Decisions used: FND-04, FND-05, FND-20, DAT-05, CON-16 (Agreed); FND-14, FND-15, FND-16, EVO-08 (Recommended)

## Purpose

The plugin `csat` sends surveys, and its author has stopped. Mira changes a copy of it, and the app should go on with that, as if
nothing had happened.

A **fork** is another package with the same key. It says in its manifest which package it **adopts**, and which versions of it. The
**original** is that package. A fork **takes over** when a release has it in place of the original.

In the examples, the original is the package `csat-one`, the fork is `csat-mira`, and both have the key `csat`. Acme is a workspace that
gave `csat` a password for its survey service. The **operator** runs the app.

What people have set up carries on, because its names stay. What somebody allowed a package to do does not: such a yes is for one
package, and the new one has to get its own.

## Stories

### S-065.1: See it before it happens

As an app developer, I can see what a fork will change, so that I decide knowing it.

Acceptance criteria:

- Given I put `csat-mira` in the place of `csat-one`, when I plan the migration (S-023), then I see: what it takes over, what it lacks,
  what it adds, each yes that is missing, and the result of a check against the promises of its capabilities (S-010) that I give with it
- Given I give no such result, or one for another version of the fork or of the promises, when I plan, then it says that the fork is
  untested, and how to check it. Planning runs no such check by itself, and nothing keeps its result
- Given `csat-mira` does not say that it adopts `csat-one`, or not the version that the app used last, when I plan, then it fails with
  `migration.not_adopted`, which names both packages and the version. No yes helps against that
- Given the fork has the same collection or field with the same ID, when I plan, then it is taken over in its place, and nothing is
  copied. A change of it is judged as for a new version of a plugin (S-023)
- Given the same name with another ID, when I plan, then it fails with `migration.name_in_use`, as in S-023.1
- Given an action has the same name and now writes more, calls more, has a higher risk or runs with another role, when I plan, then it
  is named, with each role of the app that allows it
- Given a role of the app allows all actions of `csat`, and the fork adds one, when I plan, then the action and the role are named
- Given a running app, when I ask it before the change, then I see how many waiting jobs of each kind the fork does not know, how many
  workspaces have a password for `csat`, and no content of either

### S-065.2: Lose nothing

As a member, I can work on after the change, so that I need not know of it.

Acceptance criteria:

- Given Ana may send surveys, when the fork has taken over, then she still may, with the same roles, and links to records, saved values
  and the history are as before. The history says which package made each change
- Given a workspace has turned `csat` off, when the fork takes over, then it is off there
- Given Acme set a value, when the fork has that setting too, then it counts. If the fork no longer allows it, S-046.1 holds. If the
  fork does not know it, it is kept and has no effect
- Given a job was waiting, when it is due, then the fork does it, once, with the same input. If the fork does not know that kind or
  refuses the input, then the job is shown as failed, with the reason, and can be started again. It never disappears
- Given the fork lacks a field or a collection that has data, when it takes over, then nothing is deleted: it is hidden, as if its plugin had been disabled. It keeps no other record from being deleted. To delete it for good is a step of its own
- Given the servers are replaced one after the other, when original and fork run side by side, then S-055 holds as for two versions of
  one plugin

### S-065.3: Give each yes again

As an operator, I can rely on it that a yes to one package counts for no other, so that nobody gets in by using a known name.

Acceptance criteria:

- Given the fork gets what `csat-one` stored, when I gave no yes for that, then the migration cannot be finished
  (`migration.confirm_package`, S-023.3)
- Given `csat-one` was allowed to write `ticket`, when the fork wants that too, then it needs its own yes, or the app does not load
  (S-022)
- Given a collection of `csat-one` was allowed to hold back tickets, when the fork has one that does so too, then it needs its own yes, or merging
  the files fails with `schema.needs_yes` (S-021.5)
- Given the rights with which the fork acts by itself, when nobody said yes to them for this package, then the app does not start with
  it. It fails with `access.role_not_allowed`, which names the plugin, the package and each of these rights. That holds also when they are the same as before
- Given Acme's password, when the operator gave no yes to pass on secrets to this package, then the fork gets none: for Acme it fails
  with `settings.not_set_up`, until Acme types it in again. The app starts all the same
- Given that yes, when the fork runs, then it has the secrets of all workspaces and those of the operator, each only with the address
  for which it was typed in. Olga, the owner of Acme, sees which package uses it now, and since when
- Given the fork describes `password` as a setting that is no secret, or the address as something else, when it takes over, then it gets
  no secret, also with a yes, and nobody can read one
- Given an action of `csat-one` was waiting for a person's yes, when the fork takes over, then an answer to it no longer counts, and it
  has to be asked for again

### S-065.4: Go back

As an app developer, I can go back to the original, so that a try is not for ever.

Acceptance criteria:

- Given `csat-one` comes back, when I plan, then it needs to adopt nothing: the app knows that it was there before the fork. It needs a
  new yes to the stored data. Its yes to write other collections and to its own rights counts again, if nobody took it back
- Given it is back, when anybody works with it, then all that it stored is there, with what the fork changed in it. What only the fork
  knows is hidden, and there again if the fork returns
- Given the fork made records without a value that the original requires, when I plan, then this is named, and needs a value as in S-023
- Given the fork changed something that the original cannot read, when I plan, then it fails with `migration.unsupported_change`, and
  names it
- Given Acme typed in a password while the fork ran, or the original was away for more than 30 days, when it is back, then it gets the
  secrets only with a new yes. Otherwise those that it had itself count again (S-048.3)
- Given the address of Acme changed while a password of the original rests, when that is saved, then the resting password is deleted. So it never
  goes to an address for which nobody typed it in
- Given the fork comes back after that, when Acme typed in a password in the meantime, then the same holds for the fork: it gets that one only with a new
  yes, and what it had itself is deleted if the address changed

## Limits

- **Whoever writes a manifest can claim to adopt any package.** The claim stops mistakes. Against a stranger only the yes helps, and
  reading the code: a plugin can do what the app can (FND-05).
- **One yes to pass on secrets** is for one plugin, one package and all workspaces. The operator gives it, because they answer for the
  code that runs.
- **A new version** of the same package needs none of this. Neither does a plugin that nobody used before.
- **A fork of a fork** names each package that it adopts. The one that the app used last counts, also if it was disabled before.
- **If several things are wrong,** `migration.not_adopted` comes first and alone.
- Hidden data is still found when a person's data is exported or erased (EVO-08).

## Both databases

No difference.

## Not included

- Another plugin with its own key for the same capability: its data is its own (S-001).
- Forks of the core.
- Changing stored data by code while a fork takes over (FND-14).
- Deleting hidden data for good (EVO-08).
- Different packages for different workspaces.

## Open questions

None.

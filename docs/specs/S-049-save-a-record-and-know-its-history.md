# S-049: Save a record, and know its history

Status: accepted

Decisions used: DAT-06, DAT-07, DAT-08, DAT-13, DAT-15, DAT-18, DAT-19, DAT-24, DAT-29, DAT-47, BEH-03, BEH-04, UCS-03

## Purpose

Ana answers a customer while Tom sorts the same tickets. Neither may lose what the other did, and later both want to know what happened.

The **version** of a record rises with every change. The **trash** keeps deleted records for a time. The **history** of a record is
the list of its changes.

In the examples, `message` and `task` go along when their ticket is deleted, `ticket.team` is emptied when the team is deleted, and a
customer with tickets cannot be deleted. `message` is append-only (S-020). `ticket.reference` is unique.

This holds for every way to change a record: a person, an agent, a job, a plugin. S-022 defines the actions, and S-025 says who may use
them. Where something fails, nothing is saved.

## Stories

### S-049.1: Overwrite nothing unseen

As a member, I hear when somebody changed a record before me, so that no work is lost.

Acceptance criteria:

- Given Ana and Tom both opened version 7 of a ticket and Tom saved, when Ana saves with `version` 7, then it fails with
  `data.version_conflict`. The error has the new version and the names of the changed fields that she may read
- Given both save at the same moment with the same version, when both are done, then exactly one is saved
- Given since version 7 a change only added to an amount or filled an empty field in a migration, when Ana saves with
  `expectedEditVersion` 7, then it succeeds. With `version` 7 it fails
- Given no version is sent, when a value would be replaced, then it fails with `data.version_required`. That holds also for a field that is empty: otherwise the answer would
  tell that it is. A change that only adds to an
  amount needs none, and neither does deleting. A version that is sent always counts. A program that names a record by an outside ID can say that it overwrites (S-068.5)
- Given Ana saves the values that the ticket already has, when it is saved, then its version stays, and its history has no new entry
- Given she may change a field and not read it, when she saves or tries a value there (S-051.5), then the answer, the version and all else that she sees are the same whether or
  not that value was there already. So nobody finds a hidden value by guessing it. What a refused transition tells stands in S-051, "Limits"
- Given a closed ticket is locked by its state, when anybody changes it, or deletes it, also along with another record, then it fails
  with `data.locked`, which names only the collection. A transition out of that state succeeds
- Given a closed ticket of team Blue, when somebody deletes the team, then it succeeds, and the ticket has no team and stays closed. A
  lock never stops a link from being emptied by such a deletion, or from coming back with S-049.3
- Given `message`, when anybody, also a plugin or an import, changes one, or deletes or restores it by itself, then it fails with
  `data.append_only`
- Given a new record comes with an ID of its own, also in an import, when that is no UUID of version 7, then it fails with
  `input.invalid`. The ID that a record had elsewhere goes into a field. So both databases sort alike
- Given a new record comes with an ID that another one has or had, when anything of that one is still kept, also only its history, then
  it fails with `data.conflict`. The answer is the same for a hidden, a deleted and any other record, and shows nothing of it
- Given Ana created a ticket with an ID of her own and may still read it, when she repeats that with the same content, then it counts as
  done, and nothing new is saved. That holds for 30 days, for the same caller (S-043.4), and not if the content held a secret. Otherwise, and for anybody else, it fails with
  `data.conflict`

### S-049.2: Save all of it or nothing

As an app developer, I can change several records in one action, so that no failure leaves half of it.

Acceptance criteria:

- Given `ticket.reply` adds a message and changes the ticket, when the second one fails, or the program or the database server is killed
  at any moment, then both are there with their history and events, or none of it
- Given two changes block each other in the database, when that happens, then one is repeated by itself. After 3 repeats it fails with
  `system.busy`
- Given another ticket has the reference `X1`, when Ana saves `X1`, also at the same moment, then one of them fails with `data.conflict`
- Given a ticket is deleted while somebody adds a task to it, when both are done, then no task is there without its ticket

### S-049.3: Delete, and get it back

As a member, I can undo a deletion, so that a wrong click costs nothing.

Acceptance criteria:

- Given a ticket with messages and tasks, when Ana deletes it, then all of them are in no list, count or relation any more, and each
  answers with `data.not_found`. Its reference is free for another ticket
- Given a customer has tickets, when somebody deletes the customer, then it fails with `data.in_use`. The error names the collection
  `ticket`, and neither a ticket nor how many. A plugin's collection holds a record back only if the
  app allowed it (S-021.5), and then the error names the plugin too
- Given a deleted ticket, when somebody with the right `ticket.restore` restores it within 30 days, then it is back with its ID, number,
  state, values and all that went along. A task that was deleted before it stays deleted
- Given tickets lost their team when it was deleted, when the team is restored, then each gets it back if nobody changed its team since,
  also a closed one. A ticket that got team Red, or was emptied again after that, stays as it is, and so does one in the trash
- Given something comes back or gets its link back along with a record, when that is restored, then the same rights are needed as for
  deleting it (S-025), with `restore` in place of `delete`. Without them, it fails with `access.denied`
- Given its version was 7, when it is back, then its version is higher than any it had, so that an old copy never fits. Restoring needs no version, because
  nobody can change a ticket while it is deleted
- Given its reference is taken by now, or a record that it must point to is gone, when it is restored, then it fails with
  `data.conflict`, which names the field. A relation that may be empty is emptied if its target is gone
- Given a ticket would come back with another value than it had, such as without its team because that is gone, and a rule for access uses that field, when
  somebody restores it who may not read and change this field on every ticket, then it fails with `access.denied`. The error names the field if they may
  read it. So restoring opens no ticket to more people than a change could. The same holds for each record that comes back with it
- Given somebody may not restore it, when they try, then it fails with `access.denied`, or with `data.not_found` if they could not read
  it as it was. After 30 days, everybody gets `data.not_found`

### S-049.4: Know what happened

As a member, I can see who changed what, so that nobody has to guess.

Acceptance criteria:

- Given Ana's agent changed the priority, when Tom reads the history, then the entry has the action, the time, Ana, the agent, the
  version, and the old and new priority
- Given an action changes a ticket twice, when Tom reads the history, then it is one entry, from the values before the first change to
  those after the last. If something else changed the ticket in between, the action has an entry before that and one after. If the ticket is as before in the end, there is none, and only its version
  is higher
- Given an action calls another one, or a plugin joins in, and each changes the same ticket, when Tom reads the history, then each has
  an entry and a version of its own. It names who made it, and Ana's action as the cause
- Given Tom may not read a field, when he reads the history, then neither its name nor its values are there. An entry with nothing left
  does not appear. An old link to a record that he may not read shows as unavailable
- Given a secret changed, when anybody reads the history, then it says so, without any value
- Given a deleted ticket, when somebody reads its history, then the rules count for its last values. If these are gone, only those who
  may read every ticket see it
- Given an entry, when any action or plugin tries to change or remove it, then it fails. Only its time runs out, and S-049.5

### S-049.5: Remove old values for good

As an app developer, I can have the values of a field removed from the past, so that what must go is gone.

Acceptance criteria:

- Given a customer's `name` is removed for good, when anybody reads the history or restores the customer, then no old name is there. The
  entries still say that the name changed, by whom and when, and the values of other fields stay
- Given that customer is in the trash and `name` is required, when they are restored, then their name is `-`. A required field that is no `string` or
  `text`, or that is unique, gets its default. Without one, restoring fails with `data.conflict`, which names the field
- Given the customer is not deleted, when it is done, then the name that they have now stays: whoever wants it gone changes it first. An append-only
  record cannot be changed, so there the present value goes too. It is empty then, or `-` if it is a required text that is not unique. If another required field is
  named, it fails with `input.invalid`, and nothing is removed
- Given somebody changes the same customer at that moment, when both are done, then no name from before is left
- Given the removal itself, when it is done, then the history says that it happened, and not what was removed. Neither a lock nor
  append-only stops it

### S-049.6: Hear what became of a record

As a plugin author, I can hear what happened to a record, so that what I keep about it is right, and goes when the record goes.

Acceptance criteria:

- Given `survey` listens to `ticket.closed`, when Ana closes a ticket, then the work that `survey` promises for it is saved together with the
  change, or neither is. It runs with the role of `survey`, whoever closed the ticket
- Given the same, when `survey` hears of it, then it gets the name of the event, the ID, the version and the time. For a ticket that was changed, it also
  gets the names of the changed fields that its role may read, and never a value. It hears of the change also if none of them is left, because the version is another one
- Given `survey` listens to events of `ticket`, a collection of the app, when the app has not said yes to its right to read tickets, then the app does not start, and
  the check fails with `access.needs_yes`. For its own collections it needs no yes
- Given that right covers only some tickets, or the app hides some with a restriction (S-025), when the app is checked or started, then it fails with
  `job.invalid_definition`, which names what is in the way: `survey` would hear of tickets that it may not read
- Given `ticket.closed` is a step of a state, when the role of `survey` may not read that state, then it fails in the same way: the name of the event says what
  the state is now
- Given an action of the app names an event itself, such as `employee.warned`, when the app has not agreed to it by this name, then it fails with
  `access.needs_yes`, also if `survey` may read every field of an employee: such a name can tell anything. If the app agrees to an event that does
  not exist, it fails with `job.unknown_event`
- Given what `survey` states before its code runs, when I read it, then I find each event that it listens to. If an update listens to
  one more, the lock file has a new line for it (S-013.1). If the code listens to something else, it fails with `plugin.manifest_mismatch`
- Given the app and two plugins listen to one event, when it happens, then the app hears it first, and then the plugins in the order of their keys
- Given `survey` throws when it hears of it, when Ana closes the ticket, then that fails with `action.failed`, and nothing is saved, also nothing that others
  promised for it. The report names `survey` and the event
- Given a ticket was deleted, when its 30 days in the trash are over and it leaves for good, then whoever listens to that hears it, the app and plugins alike, with its ID and last version.
  The work that they promise is saved exactly if the ticket goes. So whoever keeps a copy of its values removes it then
- Given a deleted ticket is restored, when that is done, then nobody hears that it is gone for good
- Given messages went into the trash along with a ticket, when all of it leaves for good, then each of them is heard of by itself
- Given somebody who listens throws at that, when the trash is emptied, then the records that left together with this one stay, and are tried again
  later. All others go. Nobody can restore them meanwhile. After 3 days, the report names the event and who threw
- Given `name` of a customer is removed for good (S-049.5), when somebody listens to that, then they hear the ID and the names of the fields that they may read, and not what was removed
- Given `survey` was off when tickets left for good, when it is on again and asks for a list of up to 1,000 IDs, then it hears for each whether it is here, in the
  trash, or gone. What is gone cannot be restored, so it can remove its copy. More IDs, one that stands there twice, or something that is no ID fail with `input.invalid`
- Given an ID that no ticket of this company ever had, also one of another company, when somebody asks, then it is "gone" as well. So nobody learns that there was one
- Given somebody asks who may not read every ticket, the code of the app too, when they do, then the whole question fails with `access.denied`, and not only for the hidden ones

## Limits

- By default, the trash keeps 30 days, old and new values 90 days, and the entries 400 days (DAT-24). From then on nobody is shown them. They leave the disk up to 31 days later, because a whole month goes at once ([RFC 63](../rfcs/0063-tables-that-can-grow.md)). Of a value larger than 8 KB, only the latest 100 of each field are kept,
  and the history says so of an older one.
- One action changes at most 500 records in at most 5 seconds, together with all that goes along and with
  its before hooks (S-051). More records fail with
  `data.too_many_records`, and more time with `action.too_slow`. Hidden records count too, so whoever comes close to 500 with their own can
  tell from this error how many others there are.
- If several things are wrong, the first of these comes: `access.denied` for the whole action, `input.invalid` for the input (S-022),
  `data.not_found`, `data.version_required`, any other `access` error, `data.append_only`, `data.locked`, `data.version_conflict`,
  `state.not_allowed`, then the rest.
- A gap in the versions tells that something changed that the reader may not see, or that was changed back within the same action.
- `data.conflict` tells that somebody has a unique value, also in a record that the caller may not see. So a value that is private
  should not be unique.
- Whoever changes the database directly leaves no entry, and nobody hears of it.
- **What nobody hears of later:** a record that left for good while a plugin was off, or while a server of an older release emptied the trash that does not
  know who listens. So whoever keeps copies also asks from time to time, and more often than entries of the history are kept: after that, a new record can have the ID of an old one.
- **What nobody hears of at all:** a collection that a migration removes, and a whole workspace that is deleted (S-040). There, nobody can ask afterwards either.

## Both databases

No difference. On a Galera cluster, all changes go to one server (DAT-15).

## Not included

- Deleting more than 500 records at once, which needs jobs (BEH-03).
- Saving both when two people changed different fields.
- Who asks for a removal for good and agrees to it, and copies in files, search, jobs, events, backups, and in the answers that are kept
  for 24 hours for a repeat (S-043.4).
- Telling other programs what happened (S-060), drafts, merging two records (S-068), and emptying the trash early.
- Deleting a `global` record: it is retired (S-021).

## Open questions

None.

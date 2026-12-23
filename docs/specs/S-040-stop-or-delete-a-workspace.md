# S-040: Stop or delete a workspace

Status: accepted

Decisions used: TEN-01, TEN-02, CON-16 (Agreed); TEN-06, TEN-07, EVO-08 (Recommended)

## Purpose

Acme has not paid. Birch leaves and wants its data deleted. The people who run the platform have to act, without a mistake that nobody can take back, and without anybody in another workspace noticing.

They are members of the system workspace (S-028). A workspace is **open**, or it is

- **read-only**: everything can be read and exported, and nothing changes;
- **suspended**: nobody gets anything, and all is kept;
- **leaving**: suspended, with a day on which it will be deleted. Its owners can still read and export;
- **deleted**: for good.

Mara is a member of the system workspace with the right to do this, Olga owns Acme, and Ana is a member there.

## Stories

### S-040.1: Stop it, and it is stopped

As a member of the system workspace, I can make a workspace read-only or suspend it, so that from my answer on nothing changes there.

Acceptance criteria:

- Given people, jobs, agents and other programs work in Acme, when Mara has the answer that it is read-only or suspended, then nothing is changed there after that, whichever way a change comes and whichever server it reaches. A page that was open is no way around it. Four things go on, because they are no work of anybody in Acme: what a migration or a change of the key does to every workspace (S-027, S-078), the entries about what happened, taking a right away as below, and removing what has reached its end, such as the trash after 30 days. While the reason `legal` holds, nothing is removed that way
- Given a change had begun before, when she stops Acme, then it is saved or it fails, and its sender hears which. One that takes longer than 60 seconds is broken off, and nothing of it is saved
- Given Acme is read-only, when Ana changes anything, then it fails with `workspace.read_only`. She can read, look for records, export and sign in. Olga can still end sign-ins and stop tokens, agents and members: taking a right away never waits
- Given it is suspended or leaving, when Ana, her agent or a token asks for anything, then it fails with `workspace.suspended`. The only exception is an owner of a workspace that is leaving (S-040.3). An address for a file that somebody has already works for the 5 minutes of S-058.3 at most
- Given Mara gives one of the reasons `billing`, `operator` or `legal`, when Ana is refused, then she sees the reason, and whether waiting helps. Mara's own note on it is seen only by members of the system workspace
- Given Acme was stopped for `billing` and for `legal`, when Mara takes `billing` back, then `legal` still holds. If one reason makes it read-only and another suspends it, it is suspended
- Given Acme is suspended or leaving, when somebody who is no member of it, or a member who is suspended there and has only a sign-in, asks for anything, also for a picture that was open to everybody, then the answer equals the one for a workspace that does not exist

### S-040.2: Bring it back as it was

As an owner, I get my workspace back without losing anything, so that a late payment does no harm.

Acceptance criteria:

- Given Acme was suspended for ten days, when Mara opens it, then all records, rights, settings and secrets are as before, and it works at once on every server
- Given jobs were waiting or became due meanwhile, when Acme is open again, then none is lost and none has failed because of the pause. They run within the limits of S-056, so that Birch notices nothing, and each knows when it was due. One that comes back every hour runs once, and not 240 times
- Given a mail that says something about a time, such as a reminder, when its job runs late, then the author of the action can leave it out: the job says by how much it is late
- Given people were signed in and tokens in use, when Acme is open again, then those work that would have worked without the pause
- Given Acme was suspended because a stranger had got in, when Mara opens it, then she can say that every sign-in has to be proven again, and that tokens, agents and receivers rest until an owner lets them go on

### S-040.3: Delete it, and be able to change my mind

As a member of the system workspace, I can delete a workspace after a time to think, so that no click destroys a company.

Acceptance criteria:

- Given Mara wants to delete Acme, when she sends it, then she has to prove who she is (S-034) and to type the name of Acme. She sees before how many members, records and files it has, and never their content. Then it is leaving
- Given it is leaving, when that begins, then each owner gets a mail that says until when it can be taken back. It comes from the account of the operator (S-048.2). The operator sets the time, from 0 to 365 days, and 30 count if nothing is set. If a mail could not be sent, the state names the owner by ID, so that Mara can tell them another way
- Given it is leaving, when Olga looks, then she sees the day. She can read and export everything, and nobody can change anything. While it is also suspended for `legal` or `operator`, she sees only the day and the reason, and everything else fails with `workspace.suspended`. Suspended for `billing`, she can still take her data with her
- Given that day has not come, when Mara takes it back, then Acme is as it was before, with the same reasons
- Given deleting has begun, when anybody takes it back or opens it, then it fails with `workspace.being_deleted`
- Given the reason `legal` holds, when the day comes, then nothing is deleted, and the state says why. Once that reason is taken back, it is deleted, but not before 24 hours have passed
- Given the system workspace, or the only one of an app that allows no more, when somebody stops or deletes it, then it fails with `workspace.reserved`

### S-040.4: Be sure that nothing is left

As an owner, I can rely on "deleted", so that I can say it to my own customers.

Acceptance criteria:

- Given Acme was deleted, when somebody looks through every table, file, search, waiting job, event and saved answer for its ID, or for a marked text that stood in its records, then there is nothing, also not in what a plugin left that is no longer in use (EVO-08). Only this is left: the receipt, the name that stood in its address, and the entries about it in the history of the system workspace. Each of those entries keeps the ID of Acme, what was done, the kind of reason, when, and the ID of the member of the system workspace who did it. Notes and all names of people and companies are gone from them. Outside the database, the notes of S-074.4 keep its ID until no backup can hold it any more
- Given an isolated workspace, when it is deleted, then its database and its file storage are empty or gone. If the app may not remove them, the state says so and names what is left to do
- Given a plugin keeps data about Acme somewhere else, when that cannot be deleted, then it is tried again, and Acme does not count as deleted. The state names the plugin and since when
- Given a server is killed while it deletes, when another goes on, then the result is the same. Meanwhile others work as before
- Given all is gone, when Mara looks, then there is a receipt: the ID of Acme, the ID of the member of the system workspace who did it, when, and how many things of each kind. It has no name of a person or company, no note and no content
- Given the name of Acme in its address, when somebody creates a workspace with that name later, then it fails with `workspace.name_retired`. Otherwise old links and mails would lead to strangers. Mara can release it, by naming it
- Given a backup brings Acme back, when the app starts with it, then Acme is served to nobody, and it is deleted again. The receipt says until when backups may hold it

## Limits

- **Rights:** only a member of the system workspace with a right to it. Stopping, deleting and the reason `legal` are three rights. All others get `access.denied`, an agent or token `access.person_only`. Nobody gets any right inside Acme by this.
- **Order of errors:** `access.person_only`, `access.denied`, `workspace.not_found`, `workspace.reserved`, `workspace.being_deleted`, and then those of proving who one is. For a member of Acme, `workspace.suspended` comes right after the errors that say who asks (S-042) and before everything else: whose token has ended hears that. `workspace.read_only` comes after `access.denied`.
- **Doing the same again** succeeds and changes nothing.
- **The history** of Acme, and that of the system workspace, say who did what, when and why.
- **While a database cannot be reached,** its workspace cannot be stopped: the answer is `workspace.unavailable`, and nothing is promised.
- **The logs of the servers** can hold the ID of Acme for as long as the operator keeps them. The app cannot remove that.
- **What had left Acme before,** such as mails, exports and calls to other programs, cannot be called back.
- **60 seconds, 24 hours and 30 days** are starting values of the design plan or set here.

## Both databases

The results are the same.

## Not included

- Moving a workspace to another database (TEN-10), and what an export looks like (DAT-37).
- Owners who stop or delete their workspace themselves.
- The accounts of people, who may belong to other workspaces too. Deleting all about one person comes later (TRU-08).
- Prices and bills, and stopping by itself when somebody has not paid.
- Backups themselves.

## Open questions

None.

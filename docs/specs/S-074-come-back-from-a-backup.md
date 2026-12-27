# S-074: Come back from a backup

Status: accepted

Decisions used: OPS-01, OPS-02, CON-16 (Agreed); OPS-08, OPS-09, TRU-03 (Recommended)

## Purpose

At night the disk of the database breaks. Mara, the **operator**, runs the app and has a backup from an hour before. Two things decide how the day goes: whether anybody ever tried that backup, and what the app does when it wakes up an hour in the past.

The tools of the database make the backup and bring it back. The framework does not replace them. It says whether what came back is whole, and keeps the app from doing harm with old data.

The **moment** is the time to which the data goes back. A **copy** is a backup that was brought back on another server, to try it.

## Stories

### S-074.1: Know that the backup is good

As an operator, I can have a backup proven on any day, so that I do not learn on the worst one that it is worth nothing.

Acceptance criteria:

- Given a copy, when I have it proven with a command, then I hear its moment, and whether it is good: every table is there, the last saved changes are there as a whole, the key opens what is locked (S-078), each file that a record names is in the storage, and this version of the app can use it. A copy from before the last migration is good too, if this version can expand it (S-027). The answer then names the migrations that it needs
- Given one of these fails, when it ends, then it fails with `backup.not_good`, and names everything that is wrong, and what it could not find out. That is never "good"
- Given a copy, when it is proven, then no mail, job or call to another program goes out from it, no code of a plugin runs, and nothing in the production database changes but the note about the result
- Given I ask for the state of the app, when I look, then it says when a backup was last proven good, its moment, and how long it took to bring back, if I told the command when I had begun. Never proven, or longer ago than 8 days, is a warning
- Given the target is the database that the app is using, when I have it proven, then it fails with `backup.not_a_copy`

### S-074.2: Wake up without doing harm

As an operator, I can bring the app back with old data, so that nothing goes out twice and nothing deleted returns.

Acceptance criteria:

- Given the database of the real app was brought back from a backup, and not to try something with it (S-086), when a server starts, then the app notices by itself that its data is older than it was. It serves nobody, fails with `backup.brought_back`, and names the command with which I go on. This holds when more than 5 minutes are lost, and as long as something outside the database is newer than it (see "Limits")
- Given the backup is from before the last migration, when I use any command to migrate, then it fails with `backup.brought_back` too. The command of this story can read such a database. After my yes, it expands it first, and then does the rest
- Given I use that command, when it has looked, then it shows the moment, from when on changes are lost, and what does not fit together. It changes nothing before I say yes (S-032.2)
- Given mails, jobs, calls to other programs and work for a later time were waiting at the moment, when the app is open again, then none of them runs: they may have been done already. I see how many of each kind there are and from when, and decide for each kind, or for one workspace, whether they run or are dropped. What is promised after that runs as always
- Given anything was taken away after the moment, when the app is open again, then it stays away (S-074.4)
- Given another program has a mark in the feed, when it uses it, then it fails with `feed.restarted` (S-060.1), so that it does not believe that it knows everything
- Given a workspace has a field that counts up by itself, such as the number of an invoice (S-020), when the command has looked, then it shows each such counter with its workspace and collection, the last number that it knows, and the next one that it will give. Numbers that were given out after the moment stand on papers of customers, and nothing here knows them
- Given I name no number, when I say yes, then each counter leaves out at least 100 numbers. It leaves out more if it had given out more in the 30 days before the moment, or in twice the time from the moment until my yes, whichever is longer: then that many. So after invoice 1041, with 60 in that time, the next one is 1142, and with 400 it is 1442. A counter that had given out none yet goes on with 101
- Given I know better, when I name the next number for a counter, then it goes on with that one. If it is not higher than the last one that the command knows, it fails with `backup.number_too_low`, which names both, and nothing has changed
- Given a higher number turns up on a paper after the app is open again, when I name a next number once more, then the counter goes on there. It never goes back: below the next number that it would give anyway, it fails with `backup.number_too_low`
- Given Ana opened a ticket before the return and has signed in again, when she saves it with the version that she saw before, then it fails with `data.version_conflict`, and nothing is saved. That holds whatever version the ticket has now, also the same one, and for a program or a waiting job of the app that brings such a version. The error says that the app was brought back from a backup, and to which moment. It names no changed fields, because nobody can know them
- Given she opens the ticket again after the return, when she saves it, then this works as always
- Given a request was done before the moment, when it comes again after the return with its repeat key, then it gets the first answer, as in S-051. If it was done after the moment, neither the change nor the key is there, so it is done. If it brings a version from before the return, it fails as above
- Given the command was stopped, when I start it again, then it goes on, and nothing is done twice. No counter leaves out numbers a second time

### S-074.3: Know what does not fit together

As an operator, I can see what is missing after the return, so that I can tell people before they find out.

Acceptance criteria:

- Given a record names a file whose content is gone, when the command has looked, then the record stays, the file says that its content is missing, and the list names the workspace, the collection, the ID and the field
- Given secrets that the key does not open, when it has looked, then S-078.4 holds, and the list says how many of which workspace
- Given the list of all workspaces and the database of an isolated one come from different moments, when they differ, then no workspace is served that only one of them knows, or that two databases claim to have. The list names it, and I decide
- Given only the database of an isolated workspace was brought back, when servers go on, then only that workspace is held, and all others work. Their counters go on without a gap, and what was opened there can be saved
- Given Olga owns Acme, when she signs in after that, then she sees from when to when changes are lost, and for each counter which numbers were left out, and nothing of other workspaces

### S-074.4: What was taken away stays away

As an owner, I can rely on it that nobody comes back with the old data, so that a broken disk opens no door.

Acceptance criteria:

- Given the app takes something away, such as a member, a right or a password, or makes something stricter, when it answers, then it has also noted that **outside the database**. A note holds IDs, the kind and the time. What has no ID, such as a role, a setting or a plugin, stands there with the key that the app's files give it. No name of a person or a record, no value and no secret is there. If it cannot be written, the action is done all the same, the note is tried again, and the state says since when notes are missing
- Given the notes are complete, when the app is brought back, then each of these is done again before anybody is served: a member removed or suspended, a role or right taken away, a token, agent or receiver stopped, the old secret of a token or a receiver that got a new one, a secret of a workspace that was stopped, replaced or deleted (S-048), a plugin turned off for a workspace, unless it protects something or is needed by one that does (S-046.4), a company's sign-in service removed, an invitation or another link that was used or stopped, a workspace stopped or deleted (S-040), and values removed for good (S-049.5). So Ben, whom Olga removed at 2:20, does not get in, although the backup is from 2:00. Olga sees a list of what was done again, because something of it may have been given back later
- Given Ana replaced her password, her address or a second proof after the moment, when somebody uses the old one, then it fails with `auth.failed`, and no link goes to the old address. She gets in with what still counts, or as somebody who has lost every way in
- Given a rule was made stricter after the moment, such as a new restriction, when the app is open again, then the role or collection that it was about gives nobody but owners anything, until an owner has looked at it: the note does not know what the rule said
- Given Ana was taken out of team Red after the moment, or what an attribute (S-025) says about her changed in another way that can have taken something from her, when the app is open again, then each rule that uses this attribute gives her nothing, until an owner has looked at it. The note holds the attribute and her ID, and not what changed. So she does not read the tickets of Red, although she still has her role
- Given the address, the account or the events of a receiver (S-060) were changed after the moment, when the app is open again, then it is off, and nothing is sent to the old address. The list names it, until somebody who may do so has looked at it and turns it on. A company's sign-in service that was changed rests in the same way: nobody comes in through it before
- Given Ben stopped or replaced the password of Acme's mail after the moment, or changed the address that it goes to, when the app is open again, then the old password is gone. Sending fails with `settings.not_set_up` until somebody types one in, and the operator's account does not step in (S-048.1). If Acme had given up its whole account, that is done again too, and then the operator's counts as before
- Given a plugin that protects something (S-046.4) was turned on or off for Acme after the moment, when the app is open again, then it is on, and the list says so. Turning it off again would take a protection away. Each plugin that it needs is on too, also one that was turned off after the moment, because a plugin that is on always has what it needs. The list names those as well
- Given a limit was made stricter after the moment (S-056.3), when the app is open again, then the one of the moment counts, and the list names it for whoever may change it. The note does not know the number, and a limit opens no door
- Given the key was changed or seen after the moment (S-078), when the command has looked, then it says so, and the old key does not count as a good one
- Given all of this, when anybody comes who was signed in before, then every sign-in has ended, and they prove again who they are
- Given notes are missing for any time after the moment, or the app cannot tell, when I use the command, then it says from when on, and that deleted things may be back. No workspace is served then until I open it. I can let in one person who was an owner of it at the moment, and I have to ask the company first who that is, and at which address: the old one may be in the wrong hands. All who were owners then get a mail about it. That person sets a new password by mail. All other members, tokens, agents, receivers and links, and the secrets of the workspace, rest until they let them go on. What needs a resting secret fails with `settings.not_set_up`, and the operator's account does not step in, as for a stopped one (S-048.1)

## Limits

- **How long backups are kept** is stated once by the operator, and 35 days count if nothing is stated. The content of deleted files is kept at least as long (S-058.5), and S-040.4 and S-078.2 take the day from there.
- **To notice an old database,** the app needs something that is not in it. The notes of S-074.4 can be that. If they are lost too, the last criterion there holds.
- **What the app cannot notice:** the notes were brought back together with the database, such as with a snapshot of the whole server. Then everything fits together, and nothing shows the time that is lost. I have to use the command before I start a server, and to say that this was a return. The last criterion of S-074.4 then holds, from the moment on. The guide says so where it speaks of snapshots, and the operator can name a second place for the notes, on another machine. If either place is newer than the database, the app notices it.
- **Up to 5 minutes** can be lost when another server takes over (S-052). That is not a backup, and the app does not notice it. So a number from these minutes can be given out twice, and a version from them can fit again.
- **More numbers than were left out** may have been given out after the moment. Then some come twice, until I name a higher one. A gap can be explained, and two papers with one number cannot, so the command leaves out more than it seems to need. Olga sees which ones were left out (S-074.3).
- **Versions:** "before the return" means before the last one, if there were several. A record may have a higher version after the return than at the moment. That is no change, and its history has no entry for it. A version that the framework itself keeps, such as that of a change planned for later (S-026), came back together with its record and still fits.
- **The 24 hours of a repeat key** go on while the app is down. After a longer time, a request from before the moment that is sent again is done twice.
- **Records are as they were at the moment.** A ticket that was moved from Red to Blue later, or made confidential, is in Red again, or open. Whoever could read it at the moment can do so again, until somebody changes it. Olga sees from when to when changes are lost (S-074.3).
- **What cannot be repaired:** a request that was done after the moment and is sent again is done again, and a program outside may know things that are no longer here. An invoice from the lost time that somebody enters again gets a new number, because nobody can type one in (S-022).
- **Who may do this:** whoever has the settings and secrets of the app on its server, as in S-072. Nothing over the network. The history says what was brought back, and when.
- **No content of a record** stands in an error or a list, only IDs.
- **8 days, 5 minutes, 100 numbers and 30 days** are set here, and none was tested. In the last moments before the disk broke, a note can be missing together with the change itself. The plan proves a backup once a week.
- **If several errors apply:** `backup.brought_back` comes before every error about migrations. For the commands: those of S-032, then `backup.not_a_copy`, `migration.release_too_old`, `security.wrong_key`, `backup.not_good`, `backup.number_too_low`.

## Both databases

The results are the same. How a backup is made and brought back differs, and the guide for operators says how for each.

## Not included

- Making backups, keeping them, and locking them. The guide says what a backup needs, and that the key does not belong beside it.
- Bringing back one workspace, or one deleted project of it, while the others go on. It has to come before version 1, and needs the export of a workspace first (DAT-37). Single records come back from the trash (S-049.3).
- How much may be lost and how long it may take. The plan has numbers (OPS-09), and nobody has tested them.
- A server that fails while another takes over (S-052).

## Open questions

None.

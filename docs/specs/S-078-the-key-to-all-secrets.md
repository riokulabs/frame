# S-078: The key to all secrets

Status: accepted

Decisions used: CON-16 (Agreed); TRU-01, TRU-03, EVO-12 (Recommended)

## Purpose

Acme typed in the password of its mail, Birch its key for payments (S-048). The app keeps such secrets locked. One **key** opens all of them. It stands outside the app and its database, and S-057.5 refuses to start without it.

One day a colleague leaves who has seen the key. On another day the server that held it burns down. Mara, the **operator**, runs the app and must be able to act on both days.

A **locked** value is everything that the app keeps and can read again only with the key: the secrets of workspaces and receivers (S-060), and what the codes of an authenticator app are made from. Passwords of people and tokens are not among them, because nobody can read those. The **mark** of a key is a short text by which one can tell two keys apart, and which helps nobody to find the key.

## Stories

### S-078.1: Know that I have the right one

As an operator, I can find out whether my copy of the key is good, so that I do not learn it on the worst day.

Acceptance criteria:

- Given a new app, when its key is made, then the command says that a copy has to be kept, and not beside the database or its backups
- Given I ask for the state, when I look, then I see the mark of each key that is still needed, since when it is in use, and for how many locked values. Until I have tried a copy, the state says so
- Given I hold a copy, when I try it with a command, then I hear whether it opens what is locked, and nothing else changes than the day of the last try. Another key gives `security.wrong_key`
- Given the first server of an app started with a key, when another one starts with a different key, then it does not start, with `security.wrong_key`, also when nothing is locked yet. The error has the marks of the keys that are needed. The same holds whenever a key is missing that something still needs. Otherwise two servers would lock with two keys, and nobody would notice. In a copy, only what was locked there counts for this (S-086)
- Given a database cannot be reached at the start, so that nobody can tell, when the server runs, then it opens and locks nothing there before it has compared the key
- Given only what is locked in the database of an isolated workspace needs another key, when a server starts, or that database comes back while it runs, then only that workspace is not served (S-014.2). Its people get `workspace.unavailable`, and the state says `security.wrong_key` with the mark

### S-078.2: Change it while people work

As an operator, I can change the key by day, so that nobody waits for a good moment.

Acceptance criteria:

- Given every server has the new key beside the old one, when I start the change with a command, then everything new is locked with the new key at once, and all that is there already is locked again. Meanwhile each secret can be used, no mail fails, and nobody is signed out
- Given a server that runs does not have the new key, when I start the change, then it fails with `security.key_not_everywhere`, names that server, and nothing has changed
- Given the change was stopped at any point, when I start it again, then it goes on. A second one at the same moment fails with `cli.busy`
- Given the database of an isolated workspace cannot be reached, when the change runs, then it does all others, says which one is left, and ends with 1. The old key is still needed for it
- Given Ben saves a new password while the change runs, when it ends, then his new one counts
- Given the change ended, when I ask for the state, then it says that nothing here needs the old key, and until which day a backup may need it. That is the time for which backups are kept, which the operator states. If nobody stated it, it says `unknown`
- Given the new key is the old one, or breaks S-057.5, when I start the change, then it fails with `security.same_key` or `security.unsafe_start`

### S-078.3: Know what else to do when somebody saw it

As an operator, I can see what a stranger may have read, so that I do not stop at the new key.

Acceptance criteria:

- Given I say that the old key was seen, when the change ends, then I get a list of all that was locked with it, and who can replace it: each setting with its workspace and plugin, each receiver, and how many people use an authenticator app. It has no value, and says that the new key does not help where somebody already has a copy of the database
- Given somebody has the old key and an exported copy of the database that was made after the change ended, when they try, then nothing opens
- Given Olga uses an authenticator app, when the old key was seen, then she gets a mail, and hears at each sign-in that she has to set up the app again, until she has. Until then somebody else could make her codes
- Given Acme's password is on the list, when Olga or Ben looks at the settings that they may see, then it says that it should be replaced, and since when. It says nothing of other workspaces. For a secret with which something comes in, it says to stop the old one first, because it would count for 24 more hours (S-048.1). Once a new one is saved, the hint is gone, and the entry in my list too
- Given I did not know it at the time, when I say later that an old key was seen, then I get the same list, without what was replaced since then

### S-078.4: Go on when it is gone

As an operator, I can run the app without the lost key, so that only the secrets are lost.

Acceptance criteria:

- Given the key is gone and I gave a new one, when a server starts, then it fails as in S-078.1. The error also names the command for a lost key
- Given I use that command, when it runs, then it shows how many locked values of how many workspaces will be deleted, and asks as S-032.4 says. Before my yes, nothing is lost, and if the key is found, all is as before
- Given I said yes, when the app starts, then all records, their history, and the passwords and tokens of people work. Whoever used an authenticator app does not get in with the password alone: a proof that is gone never counts as one that was never asked for. Anything that needs a deleted secret fails with `settings.not_set_up`, and no account of the operator steps in (S-048.1)
- Given this happened, when Olga or Ben looks at the settings that they may see, then each secret that is missing is named, so that they know what to type in
- Given one of two keys is gone during a change, when I use the command, then only what is still locked with that one is deleted
- Given a copy of the production database on a test server, when it starts with any key, then it cannot use the secrets of customers (S-086.2), and the command deletes them there

## Limits

- **Every locked value says with which key it was locked,** by its mark, from the first released version on. Without that, no key could ever be changed (EVO-12).
- **The key itself** is in no answer, log, error, history, state, or command that others on the computer can read. The commands take it from where S-012 allows secrets to stand, never as an option.
- **Who may do this:** whoever has the settings and secrets of the app on its server, as in S-072. Nothing of this can be asked over the network.
- **The history** says that the key was changed, was seen or was lost, when, from which mark to which, and "command line". Acme's history names only what is Acme's.
- **If several errors apply:** those of S-032, then `security.unsafe_start`, `security.same_key`, `security.wrong_key`, `security.key_not_everywhere`.
- **A copy of the server's files** can hold old rows for a while that the old key opens. That is one more reason to replace what is on the list.
- **The mark** helps nobody as long as the key is random. So a command makes keys, and the guide says not to invent one.
- **This does not protect** against somebody who controls a running server: they can read what the app reads.
- **No time is promised** for a change. It says how much is done.

## Both databases

The results are the same.

## Not included

- Keys that another service holds, such as that of a cloud. They come as plugins (TRU-03).
- Fields of records that are locked on purpose (TRU-04).
- How people who lost the codes of their authenticator app get in again. That belongs to signing in.
- Making backups, and bringing one back.
- Changing a secret of the operator's own settings (S-012).

## Open questions

None.

# S-080: Who was in our data

Status: accepted

Decisions used: DAT-13, CON-16 (Agreed); TRU-02, TRU-06, AIN-08, OPS-07 (Recommended)

**One part comes later:** what is noted about signing in rests on that part (S-033, S-034), and what is noted about a company's service waits for its test (S-045). The rest does not depend on it.

## Purpose

Ana's laptop was stolen on Monday. On Thursday, a customer asks Olga, an owner of Acme, whether somebody saw their data. The history says who changed a record (S-049). It does not say who came in, was refused or took data out. The log cannot answer either: it may lose entries, and Olga may not read it (S-057).

The **access record** of a workspace holds these things, in order. One of them is an **entry**.

## Stories

### S-080.1: Find out what happened since Monday

As an owner, I can ask who did what with our data, so that I can answer my customer today.

Acceptance criteria:

- Given Ana's sign-in was used for Acme, when Olga looks at the days since Monday, then she sees when it was first and last used on each of them, how Ana had proven who she is, the browser as plain text, and from which network address
- Given somebody exported customers, or got the content of a file, when Olga looks, then she sees who, when, which collection and how many records, or which file
- Given Ana, a token or an agent only read lists or single records, when Olga looks, then she sees for each day how many records of which collection each of them got. For an agent, each question is an entry of its own (S-031.5)
- Given a plugin or a job reads with rights of its own, a receiver is called, a program reads the feed, or somebody without an account reads through a link or what is open to everybody, when Olga looks, then each of these is counted by the same rule: day, collection, how many, and the name of the plugin, receiver, program or link. No way to a record is left out: a way that comes later is counted from its first day
- Given a collection of which the app says that reading it is to be noted, when anybody gets content of its records, whichever way, then there is an entry with the ID of each of them. A list of 50 salaries gives 50 IDs, and so do a search, an export, a plugin and an agent. An answer that is only a number, such as a count, is counted
- Given somebody was refused something in Acme, when Olga looks, then she sees who, when, which action or collection, and the code. A name that does not exist is not repeated: all such tries are one entry with a number
- Given a right, a member, a token, an agent, a setting or a secret was changed, or a plugin used a secret, when Olga looks, then it is in the same list. A use of a secret is counted for each hour and plugin
- Given an agent did any of this, when Olga looks, then the entry names the agent and for whom it acted. Whoever has left is still named
- Given Olga asks for one person, one kind, one record or a time, when the list comes, then it holds only these, in order, in pages as in S-050

### S-080.2: Rely on it

As an owner, I can rely on the access record, so that nobody can clean up behind them.

Acceptance criteria:

- Given anybody in Acme, a plugin, a token or an administrator, when they try to change or remove an entry in any way, then there is no action for it: it fails with `action.unknown`, and is counted as S-080.1 says for a name that does not exist
- Given an export, the content of a file, a change of a right, or reading a collection whose reading is to be noted cannot be noted, when it is asked for, then it does not happen, and fails with `system.busy`. A refusal stays a refusal, and the record says how many entries are missing, and for which time
- Given the same refusal comes 10,000 times within an hour, when Olga looks, then it is one entry with the number, the first and the last time. No other entry is left out because of it
- Given a server is killed, when Olga looks, then an export that was sent is there. How many records somebody read may be too low by the last minute, and never by more
- Given Olga looks at a time from which entries were already removed, or before anything was noted, when the list comes, then it says from when on it is complete. After a return from a backup (S-074), it names the time for which entries are lost

### S-080.3: Show it only to those whom it concerns

As a member, I can rely on it that not everybody follows my steps, so that the record protects me too.

Acceptance criteria:

- Given Ana has no right to the access record, when she asks for it, then it fails with `access.denied`, also if she may read all records and their history. Olga has that right and can give it (S-042)
- Given somebody read the access record, when Olga looks, then that is an entry too
- Given the access record of Acme, when an agent asks for it, then it fails with `access.person_only`. A token can read it if its rights name it, so that another program can watch over it
- Given Ana works in Birch too, or tried a wrong password, when Olga looks, then nothing of that is there: it does not belong to Acme. Ana sees the failed tries for her own account beside her sign-ins (S-034.1)
- Given somebody with a valid sign-in who is no member of Acme asks at its address, when Olga looks, then she sees how often that happened on each day, and not who it was
- Given a member of the system workspace, when they ask for the record of Acme, then the answer is the one for a workspace that does not exist (S-028.2)
- Given a marked text in a record, a question, a password, a wrong password or a name of a file, when I search all entries for it, then it is not there

### S-080.4: See what belongs to no workspace

As an operator, I can see tries to get in, so that I notice an attack that no customer can see.

Acceptance criteria:

- Given somebody fails to sign in, when a member of the system workspace with the right to it looks, then they see how often in each hour, from which network addresses, and for which accounts by their ID. What was typed is never there, also not an address without an account: it could be a password in the wrong field
- Given anybody changed something in the system workspace, stopped a workspace, or used a command on the server (S-072), when they look, then it is there

## Limits

- **The words of an agent's question** stand in no entry. They are kept beside the access record for 90 days, and the entry points to them. Only those see them whom S-031.5 names: who may read those records. For all others the entry says that there are words, and not which. They are in no export of the access record.
- **How long entries stay:** 400 days, and the operator can set 30 to 3,650. Then they are removed for good. Olga sees which number holds.
- **The network address** is noted without its last part, unless the operator sets that it stays whole. Who sees the record sees which of the two holds.
- **The name of a browser** is cut after 200 characters.
- **A plugin that goes around the framework** with code or SQL of its own is not counted there (FND-05). The list names the plugins that say that they do.
- **The history stays what it is.** A change of a record is not noted twice: the list of S-080.1 only leads there.
- **It is no proof against somebody who controls the server or the database.** Sealing entries waits for a test (TRU-05).
- **Speed:** reads are counted, not written down one by one, and wait for nothing. Only reading a collection whose reading is to be noted waits for its entry.
- **After a deleted workspace** its entries are gone too. An owner who needs them exports them before.
- **Order of errors:** `access.person_only`, `auth.missing_scope`, `access.denied`, and then those of asking a question (S-050).

## Both databases

The results are the same.

## Not included

- Warning somebody by itself when something looks strange.
- Screens. The first release has none.
- What an operator needs to find a fault (S-057).
- What becomes of entries when all about one person is deleted (TRU-08).

## Open questions

None.

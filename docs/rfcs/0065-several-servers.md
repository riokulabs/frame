# RFC 65: Several servers of one app

Status: accepted

Stories: none of its own. It keeps the promise of S-042 and S-055 that a right that was taken away is gone with the next request, on every server

Decisions used: OPS-02, TEN-01, AUT-02 (Agreed); AUT-10, SHR-04 (Recommended)

## What you see of it

You write nothing. Start a second server with the same settings, and it works. There is nothing to set up between them, and no server knows the address of another one:

```
$ frame servers
web-1   2.4.0   web    10 connections   seen 4 s ago
web-2   2.4.0   web    10 connections   seen 9 s ago
```

In NestJS, a second server means Redis: for the queue, for the limits, for the cache, and so that a job at 8 o'clock does not run twice.

**No server believes a message. What decides something is read from the database, each time.** Messages could only make things faster, and one that is lost must never keep an old right alive.

| Question                                 | Answer                                                                                                                                                                                       |
| ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Do they know each other?                 | Each writes a sign of life every 15 seconds: name, release, connections (RFC 63). It is there for `frame servers`, for a new release beside an old one, and for the share of the connections |
| Who takes the work of one that died?     | Any other. A job belongs to a server for 60 seconds, and the server prolongs that while it lives. After that, the next one takes it. Nobody has to notice the death first                    |
| Who does what has to happen once?        | Whoever takes the job for it. There is no leader, so there is no minute without one                                                                                                          |
| A role is taken away on one server?      | The next request on every server is refused. See below                                                                                                                                       |
| `limit: "60 per minute"` over all?       | Each counts for itself, and they compare once a second ([RFC 60](./0060-around.md))                                                                                                          |
| Live updates to people on other servers? | Each server asks once a second which companies have moved (RFC 63). It comes with their design                                                                                               |

## Rights in memory

This is what makes each request faster. Today a server reads all roles of the member and puts their rules together, for every request. From now on it keeps the finished rules, and asks only whether they still hold:

- `sys_workspace` and `sys_member` each get a column `rights`. Whatever changes a role or a restriction of the company writes a new random ID into the first, in the same transaction. Whatever changes the state, the roles or the teams of a member does so in the second.
- The statement that finds the member reads both IDs. If they are the ones in memory, the kept rules hold. Otherwise the roles are read after that, in the same transaction, and kept under the IDs that were read first. So a change in between can only make them newer than their ID says, and the next request reads them again. A change asks again in its own transaction, as now.
- Kept are the rules, and with them the IDs of the member's teams, which the second ID covers. The time and what was asked for are filled in for each question. If a role or a team ends at a set time, what is kept ends then too, by the clock of the database. The release is part of the key, because roles also stand in code. At most 10,000 members are kept, for 10 minutes, and those that were quiet longest go first.
- **Random, and not a number that rises:** after a backup was brought back, a number could come a second time and mean other rights. A change that is undone leaves nothing behind either: its ID never comes again.

## What we did not choose

- **A message for each change,** through Redis or `NOTIFY`. MariaDB has no `NOTIFY`, and it does not work behind programs that share connections. One lost message would keep a right alive. A plugin can bring Redis later, to make what is only faster still faster.
- **A row that all servers write to,** such as one counter for the whole app. Everybody would wait for it.
- **Messages about what is out of date,** now. Nothing reads them yet. They come with the cache for ready answers, once a second for each server, and each answer there says how old it may be.

## What it costs

A change of a role lets every member of that company read their roles once more, on each server. Whoever changes roles with SQL by hand has to write a new ID too, or it takes up to 10 minutes. Two columns more, so they come before the first release.

## Order of building

|     | Slice                                                             | Needs         |
| --- | ----------------------------------------------------------------- | ------------- |
| 1   | The two columns, and a new ID with everything that changes rights | Nothing       |
| 2   | Rights in memory                                                  | 1, RFC 58, 2b |

**Not measured yet:** how much time a request saves. Slice 2 measures first, with 200 roles, and is dropped if a list gains less than a tenth.

**How it is proven:** with 1, 2 and 4 servers on both databases, a role is taken away on one, and the next request on another one is refused, 1,000 times in a row. The same for a member who is suspended, a team, a restriction, and a role that was changed while a request runs. A test looks at every action that changes one of the tables of rights, and fails if it writes no new ID.

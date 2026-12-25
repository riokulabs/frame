# RFC 65: Several servers of one app

Status: accepted

Stories: none of its own. It keeps the promise of S-042 and S-055 that a right that was taken away is gone with the next request, on every server

Decisions used: OPS-02, TEN-01, AUT-01, AUT-02 (Agreed); SHR-04 (Recommended). AUT-10 is not used yet, see below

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

## Finished rules in memory

This is what makes each request faster. Today a server puts the rules of the member's roles together for every request. From now on it does that once for each set of roles, and keeps the result:

- **The names of the roles are read each time,** as today: one statement finds the member and the roles, in the transaction that also reads the records ([RFC 38](./0038-the-roles-of-a-member.md) rule 5). Nothing about a member is kept. So there is nothing that could be out of date, and no server has to tell another one.
- **What the roles mean stands in the code,** and that does not change while a process runs. So the finished rules of "accountant and support" are the same for every member who has these two, in every company.
- **No value is kept with them.** The member and the time are filled in for each question. "My teams" stays a condition on the records of the app, read in the same statement as the ticket ([RFC 22](./0022-access-rules.md) rule 33). Whoever loses a seat in a team loses its tickets with the next question.
- **At most 1,000 sets of roles** are kept, and those that were not used for longest go first.

Roles that an administrator makes in the app are not built yet. Their content is data and can change, so they need a mark that is read with the names. The number in `sys_access` (RFC 38 rule 4) rises with each change of roles and can be that mark. That is what AUT-10 is for.

## What we did not choose

- **A message for each change,** through Redis or `NOTIFY`. MariaDB has no `NOTIFY`, and it does not work behind programs that share connections. One lost message would keep a right alive. A plugin can bring Redis later, to make what is only faster still faster.
- **A row that all servers write to,** such as one counter for the whole app. Everybody would wait for it.
- **Messages about what is out of date,** now. Nothing reads them yet. They come with the cache for ready answers, once a second for each server, and each answer there says how old it may be.
- **Keeping the roles of each member,** with two marks that say whether they still hold. It saves no statement, because the member has to be looked up in any case. And it would need two columns that every change of a role, a member or a team has to remember.

## What it costs

Some kilobytes of memory for each set of roles, and nothing in the database.

## Order of building

One slice, after the one transaction for a reading request (RFC 58, 2b). No table changes.

**Not measured yet:** how much time a request saves. The slice measures first, with 200 roles, and is dropped if a list gains less than a tenth.

**How it is proven:** with 1, 2 and 4 servers on both databases, a role is taken away on one, and the next request on another one is refused, 1,000 times in a row. The same for a member who is suspended, and for a seat in a team that is deleted, also in the middle of a long export. Two members with the same roles never get each other's records, and neither do two companies.

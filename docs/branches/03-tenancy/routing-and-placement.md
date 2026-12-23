# Routing, placement and connections

A request finds its workspace once, then uses a cached route to one database (TEN-07, TEN-08, TEN-09). Losing the control plane stops administration and shared sign-in at once, and work in a workspace after 60 seconds. Working on for longer is planned.

## Finding the workspace

An application enables one or more resolvers.

| Resolver | Example                                        | Best for                                 |
| -------- | ---------------------------------------------- | ---------------------------------------- |
| Hostname | `acme.example.com` or a verified custom domain | Browser applications, and the default    |
| Path     | /w/acme/...                                    | One domain, local development            |
| Token    | The workspace bound to an API token            | Machine clients and agents               |
| Header   | X-Workspace                                    | Trusted internal callers. Off by default |

- Every resolver that finds a value must find the same workspace. A mismatch is rejected before any record is read, with the same "not found" response ([S-024.3](../../specs/S-024-keep-workspaces-apart.md)). A token for one workspace therefore cannot be used on another's hostname.
- No match gives the same "not found" response as a workspace the caller cannot see.
- Custom domains need a DNS ownership check before they become active.
- A renamed slug redirects for 90 days and cannot be reused in that time. Stored references use the workspace ID, never the slug.
- Only `Host` names a workspace. `X-Forwarded-Host` and `Forwarded` count for nothing, so a proxy has to pass `Host` on as it came ([RFC 36](../../rfcs/0036-answering-requests.md)).

## Placement map

The directory is an explicit table. Today it holds the ID and the name of a workspace, whether it is isolated, its database, its state and an epoch ([RFC 35](../../rfcs/0035-workspaces.md)). Planned: a short code, a region, a placement and the schema version. The short code never changes, and search uses it to tag words. A placement is a named database with its engine, server, region, storage bucket, capacity limits and accepted modes. A workspace can only use a placement in its own region (TRU-11). The placement interface sits in the contracts package, so the data package does not import the control plane.

We do not use a hash to choose the database. A table can move one workspace without moving others, and it can place by region, plan or size. New shared workspaces go to the open placement with the most free capacity. An operator can close a placement to new workspaces without affecting existing ones.

Database passwords are not in the directory. It stores the name of a secret, which the key store or environment supplies (TRU-01).

The control plane also holds plans, plugin activation, branding, schema proposals and wrapped workspace keys. Wrapped keys have their own tables and backup.

## Cached directory

- Each process keeps the entries it uses. The soft age is 15 seconds: an older entry is still used while it refreshes in the background.
- The maximum age is 60 seconds. After that, the process must refresh before it relies on the entry alone.
- A change signal can clear entries sooner, but correctness never depends on it.
- Unknown names are cached for 5 seconds, with a size limit, so random hostnames cannot flood the control plane.
- An entry that is out of date cannot cause a wrong write, because the local row in the data database rejects it. The process then refreshes and retries once.

## Control plane outage

Today, a process goes on with an entry that is younger than 60 seconds. Every other workspace gives `workspace.unavailable`, and there is no snapshot ([RFC 35](../../rfcs/0035-workspaces.md)). The table shows what is planned.

| Function                                   | Behavior during the outage                                                                                               |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| Routing to a known workspace               | Works. After 60 seconds each request also checks the local row, cached for 5 seconds                                     |
| Existing session in a shared realm         | Works for up to 15 minutes in a process that has already checked it, then 503. Sign-outs do not take effect in that time |
| New process starting                       | Loads the last directory snapshot from file storage. Snapshots are written every 5 minutes and contain no secrets        |
| Workspace missing from cache and snapshot  | 503 with a retry time                                                                                                    |
| Sign-in through a shared realm             | Fails, because identities are global                                                                                     |
| Workspace-local users and service accounts | Work, including sign-in                                                                                                  |
| Create, move, suspend, change plan         | Fails                                                                                                                    |
| Limits                                     | Last known values apply                                                                                                  |

Shared sessions live in the control plane and are normally checked on every request. That check also returns the user's central status, so a blocked user loses isolated workspaces too. An operator can set the 15 minutes to zero for faster revocation. A shared session driver such as Valkey avoids differences between processes.

The control plane is small. It should have the most available database in the deployment, not the cheapest one.

## Connection pools

Connections follow databases, not workspaces, so shared placement needs few pools. With isolated placement, each database has a pool of its own, on both engines (TEN-13, [ADR 5](../../decisions/adr/0005-one-pool-for-each-database.md)).

- **PostgreSQL:** a connection belongs to one database. PgBouncer in transaction mode sits in front once a server holds more than about 20 application databases.
- **MariaDB:** one connection can reach every database of its server. That is not used, because then only the name of the database in each statement would keep customers apart. A statement names no database.

| Setting                                                         | Default             |
| --------------------------------------------------------------- | ------------------- |
| Connections in the shared pool                                  | 10                  |
| Connections in the pool of an isolated database                 | 5                   |
| Connections of a process in all isolated pools together         | 50                  |
| Pool of an isolated database closes, when nobody uses it, after | 60 seconds          |
| Wait for a connection                                           | 2 seconds, then 503 |

Transaction pooling rules out some session features. [PgBouncer lists](https://www.pgbouncer.org/features.html) `SET`, `LISTEN` and session advisory locks among them, and it handles protocol-level prepared statements only when `max_prepared_statements` is above zero. The core therefore uses none of the first three on pooled connections. A `LISTEN` wake-up is an optional extra on a direct connection.

## Row-level security on PostgreSQL

Row-level security is a second barrier behind the query compiler (TEN-12). It is not the authorization system.

1. Each transaction sets the workspace ID with a transaction-local setting. Its value [ends with the transaction](https://www.postgresql.org/docs/current/sql-set.html), so it should be safe with transaction pooling. The leak suite must confirm it through PgBouncer.
2. The policy compares `workspace_id` with that setting. A missing or empty value matches no rows.
3. The application connects with a role that does not own the tables. [Owners, superusers and roles with `BYPASSRLS`](https://www.postgresql.org/docs/current/ddl-rowsecurity.html) are not filtered. Migrations and backups use separate roles for that reason.
4. Unique and foreign key checks ignore these policies, and an error could reveal another tenant's row. Our keys all include `workspace_id`, so a check only ever sees the caller's own workspace.

The search index table has no policy, because one could stop the text index being used (DAT-34). Its queries must name the workspace, and results are checked again against the records.

The cost is a transaction around every read. A prototype must measure it before this becomes the production default. MariaDB has no equivalent, so its protection is composite keys, the compiler and the same leak suite.

## Depends on

- TEN-02, TEN-03, TEN-04: one data model, a separate directory and shards by workspace.
- DAT-01, DAT-04: both engines, and one compiler that adds the workspace to each query.
- AUT-02: access rules are part of the query plan before row-level security applies.
- TRU-01, TRU-11: database credentials come from the key store, and placements declare a region.

## Affects

- OPS-10: the placement map is the list that fleet migrations run through.
- OPS-04: health checks must not fail because one placement is down.
- IDN-04: session checks follow the outage rule above. Realms decide which sign-ins survive an outage, and sessions need a bounded cache.
- Data: every query runs in a transaction that carries the workspace.
- Connectivity: resolvers run before edges parse a request body.

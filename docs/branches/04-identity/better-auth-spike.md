# Better Auth: spike results and limits

Several Better Auth instances can serve separate realms in one process, on both databases. Every call goes through a guard that we own.

## What was tested

Better Auth 1.7.31 with Kysely 0.29.10 on Node.js 22.24, PostgreSQL 16.16 and MariaDB 10.11.14. Five instances ran in one process: a staff realm, two workspace realms in separate databases, and two workspace realms sharing one database. All used a custom adapter that adds `workspace_id`, hashes session tokens and retries conflicts.

| Question                                     | Result                                                                          |
| -------------------------------------------- | ------------------------------------------------------------------------------- |
| Can the same email exist in every realm?     | Yes                                                                             |
| Are sessions from other realms rejected?     | Yes, with copied cookies, renamed cookies and bearer tokens                     |
| Does the test detect a real mistake?         | Yes. Sharing both secret and store made a renamed cookie work                   |
| Does the adapter protect alone?              | Yes. With a shared secret, the workspace filter still rejected the session      |
| Do our retries work?                         | Yes, after simulated conflicts on both engines. One user and one email resulted |
| Can sign-up join our transaction?            | Yes. An outer rollback removed the user on both engines                         |
| Do 20 simultaneous sign-ups create one user? | Yes, on both engines                                                            |
| Do interleaved requests keep their realm?    | Yes                                                                             |

MariaDB 11.8 and 12.3, Node.js 26, Galera, passkeys, real SAML providers and a full OAuth sign-in were not tested.

## The guard

Plugins never receive a Better Auth instance. They receive `core.auth`, which does this for every call:

1. It ties the call to one realm.
2. A call for the realm whose transaction is open joins that transaction, so a rollback covers both.
3. A call for any other realm is an outside effect. Strict mode refuses it, because two transactions cannot commit together (DAT-07).

Steps 1 and 2 were built and tested. Step 3 is design only.

## Instance rules

- A shared realm has one instance. A workspace realm has one per workspace, created on first use and kept in a cache of 1,000 that drops the least recently used.
- Each instance has its own secret, cookie prefix and path. Secrets are derived from the root key, the realm and the workspace (TRU-03).
- Database pools belong to the framework, not to instances. Dropping an instance closes nothing.
- The adapter always adds `workspace_id`, in shared and isolated placement (TEN-02).
- Better Auth passes the raw session token to its adapter. Ours stores a hash. The Valkey session driver must do the same.
- Every upgrade runs this spike as a test, on both engines.

## Who owns it

[Vercel bought Better Auth in July 2026](https://vercel.com/blog/vercel-acquires-better-auth), and its core team now works there. It stays open source.

It stays, as long as it is replaceable (decided on December 22, 2026). The second implementation below must therefore pass the same tests before the first public release (IDN-15).

## If Better Auth fails

`core.auth` gets a second implementation from the start: **a realm that delegates to an outside OpenID Connect provider**. It is small, and it proves the contract is replaceable (FND-04).

| Trigger                                   | Action                                                   |
| ----------------------------------------- | -------------------------------------------------------- |
| Slow or missing security fixes            | Pin and patch a fork. The license is MIT                 |
| License or direction changes              | Stay on the last good version, then move realms outside  |
| The guard no longer works after an update | Move password and passkey realms to the outside provider |

Members refer to realm and subject, so content and roles do not change. Users keep their subject through a mapping table. Passwords move only if the new provider can import the hashes. Otherwise users reset them.

Writing our own password, passkey and SAML code is the last choice. It adds the most security work and gives users nothing new.

## Depends on

- IDN-01, IDN-03: realms and the provisional provider.
- FND-04: a second implementation needs a contract suite.
- DAT-02, DAT-07: our adapter, migrations and retry rules.
- TEN-02: `workspace_id` in every key.
- TRU-03: the key hierarchy that supplies each secret.

## Affects

- Operations: secret derivation and key rotation.
- Foundation: plugins may not import Better Auth directly.
- Evolution: upgrades are gated by the test suite.
- Tenancy: moving a workspace also moves its realm tables.

# Secrets, keys and encryption

The application encrypts secrets and selected fields itself. Everything else relies on disk and backup encryption, because encrypted fields cannot be searched normally.

## Key hierarchy (TRU-03)

| Level                        | Where it lives                          | Used for                                          | Rotation                          |
| ---------------------------- | --------------------------------------- | ------------------------------------------------- | --------------------------------- |
| Root key                     | Key store driver, never in a database   | Wrapping workspace keys                           | Yearly, or at once after exposure |
| Workspace key, with versions | Wrapped, in the control plane           | Deriving keys for one purpose each                | Yearly, or on request             |
| Purpose key                  | Memory only                             | Secrets, encrypted fields, lookup hashes, exports | Follows the workspace key         |
| Value key                    | Memory only, derived with a random salt | One stored value                                  | New on every write                |

Each realm and the system workspace also have a key, for sign-in secrets and control plane secrets such as repository tokens. In multi-tenant mode the wrapped keys have their own backup, kept for 7 days. In single mode they share the application's database and its backup (TEN-15), so only the root key is separate. A workspace export never includes keys. The importer decrypts and encrypts again under the target workspace.

Values use AES-256-GCM through Node's built-in crypto. A fresh derived key per value avoids counting how many times one key was used. The stored value holds a format version, algorithm ID, key version, salt, nonce, ciphertext and tag. The workspace, collection, field ID and record ID are authenticated with it, so a value copied to another record or workspace fails to decrypt.

## Key store drivers

The interface is small: `wrap`, `unwrap`, `currentVersion` and `health`. The root key itself is never returned by a remote driver.

| Driver                           | Use                                                                                   |
| -------------------------------- | ------------------------------------------------------------------------------------- |
| File or environment              | Default for small installations; the operator must back it up apart from the database |
| Cloud key services               | AWS, Google Cloud and Azure, as plugins                                               |
| Vault-compatible transit service | Self-hosted, as a plugin                                                              |

Drivers pass one contract suite (FND-04). Only the file driver is required, so OPS-02 still holds.

## Secret fields

Secrets are write-only (TRU-01). A read returns whether a value is set, when it changed and who changed it. No part of the value is shown, not even its last characters ([S-048](../../specs/S-048-secrets-and-addresses-of-a-workspace.md)). The commit record stores only the fact of a change, never the value or its hash.

Only server code can open a secret, by calling `ctx.secrets.use(ref, fn)`. The call states a purpose and writes a security event. Conditions cannot filter on a secret. Otherwise a user could guess it one query at a time.

A secret can hold a current and a previous value. New outgoing requests use the current one. Incoming signature checks accept both until the overlap ends, 24 hours by default. A connection can hold both for as long as the outside provider needs (CON-13). API tokens and passwords are not secrets in this sense: they are hashed and can never be opened.

## Rotation

1. **Root key.** A job unwraps and rewraps each workspace key. Data is not touched. The cost grows with the number of workspaces, not records.
2. **Workspace key.** New writes use the new version. A resumable job rewrites old values in batches.
3. **Retirement.** An old version is destroyed only when no live value uses it and every backup that needs it has expired.

The third rule is easy to miss. Destroying a key early makes older backups partly unreadable.

After an exposed root key, rotation alone is not enough. The attacker may already hold workspace keys, so workspace keys and the outside credentials must change too. The CLI prints this checklist.

## Field encryption and search

This is planned: a schema file has no key for it yet. A field can opt in to encryption (TRU-04). The compiler then removes operations that cannot work, and the error names the reason.

| Need                           | Encrypted field | With lookup hash         |
| ------------------------------ | --------------- | ------------------------ |
| Store and show                 | Yes             | Yes                      |
| Equals, unique                 | No              | Yes, after normalization |
| Range, sort, prefix, full text | No              | No                       |
| Aggregates                     | No              | Counts by equality only  |
| Typed index tables (DAT-10)    | Excluded        | Hash only                |

The lookup hash is an HMAC with a workspace purpose key. It reveals which records share a value and how often. It is therefore refused for fields with few possible values, such as a status or a yes/no field. Changing the workspace key also means rebuilding the hashes, so queries check both versions during rotation.

We reject order-preserving and searchable encryption in version 1. They leak more and add a design that few people can review.

## Encryption at rest and in transit

- **Disk.** Volume or managed database encryption is the operator's job. It protects lost disks, not a live database user or SQL injection.
- **Backups.** The backup command encrypts its output with a key that is not stored in the backup.
- **File storage.** Server-side encryption is requested by default. Isolated workspaces can use their own bucket and key.
- **Transit.** TLS is expected between every process and service.

## When the key store fails

Unwrapped workspace keys stay in process memory for one hour. If the key store is down, a process may keep using a cached key for up to 24 hours, with an alert. After that, operations that need encryption fail with a retryable error. Records without encrypted fields are unaffected. A new process that has never loaded a key cannot open secrets, so a restart during an outage reduces service. An operator can set the grace time to zero, which makes revocation faster and outages worse.

## Depends on

- TRU-01: secrets are write-only with a replaceable store.
- TEN-01, TEN-03: a key belongs to a workspace, and the control plane stores it.
- IDN-01: realms have their own keys.
- DAT-05: stable field IDs are authenticated with each value.
- DAT-10: typed index tables must skip encrypted values.
- FND-04: drivers share a contract suite.
- BEH-03: rotation runs as a resumable job.

## Affects

- DAT-11: conditions reject encrypted and secret fields.
- Tenancy: moves and exports must encrypt values again only when the workspace changes.
- Operations: key backup is a separate step from database backup.
- Connectivity: webhook and connection secrets overlap during rotation (CON-08, CON-13).
- Data: an encrypted field cannot enter search or vector indexes.

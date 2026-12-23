# Audit, privacy and erasure

Audit has two inputs: commit records for changes, and security events for everything that is not a change. Personal values sit in a removable part of each record, so erasure does not break the audit trail.

## What is recorded

| Stream          | Examples                                                                                           | Default retention              |
| --------------- | -------------------------------------------------------------------------------------------------- | ------------------------------ |
| Commit envelope | Subject, actor, action, cause, session, support grant or agent grant, record ID, changed field IDs | 400 days                       |
| Commit payload  | Old and new values, classified by field                                                            | 90 days                        |
| Security events | Sign-in, denied access, export, secret use, support grant, setting change                          | 400 days                       |
| Sensitive reads | Opening a record in a collection marked `auditReads`; agent reads, with query and count only       | 90 days; agent reads always on |

Every write through the data package is audited (TRU-02). That covers only changes. A failed sign-in or a data export has no commit, so it needs the second stream (TRU-06). Security events that belong to an action are written in its transaction. Denials are written separately and may be grouped under attack. The group keeps a count, so nothing is silently dropped.

Reading the audit log is itself a permission. It shows changed values only for fields that the reader may see now. Exports go out as JSON lines or through an outgoing stream to a security monitoring tool.

## Tamper evidence

A worker seals audit rows in batches, once a minute per active workspace (TRU-05). It hashes each row, combines the hashes, adds the previous seal and authenticates the result with a key that is not in the database. Sealing in the write transaction would make every write in a workspace wait for the previous one, which is the hot row that Galera handles badly.

- The sealer follows the feed, whose positions are assigned after commit (CON-09). Late commits therefore join the next seal.
- Each payload is represented by a salted hash. Erasing the payload also deletes the salt. The seal still verifies.
- Seals can be copied to storage with write-once retention. Without that copy, someone who controls both the database and the keys can rebuild the chain.
- A change made before sealing, about one minute, is not detectable.

## Personal data in the schema

Today a field says with `personal` whether it holds data about a person. Without it, the field is treated as personal, and there is a warning ([S-020](../../specs/S-020-read-the-schema-files.md), [S-021](../../specs/S-021-one-model-from-all-schema-files.md)).

The rest of this section and the erasure flow are planned (TRU-07, TRU-08). What exists is removing the old values of a field for good ([S-049.5](../../specs/S-049-save-a-record-and-know-its-history.md)). A third class, `special`, covers categories such as health. Secrets are separate. Each collection names the path to its **subject**, such as `customer` or `requester`. It can also set a purpose, a retention rule and an erasure method.

| Erasure method | Result                                      |
| -------------- | ------------------------------------------- |
| delete         | The record is removed                       |
| clear          | The value is removed, and the record stays  |
| replace        | A random label replaces the person          |
| keep           | The value stays, with a stated legal reason |

The compiler uses the class for logs, exports, AI context and copied test data. Free text and files can name anyone. The tool searches them for known identifiers and lists matches for a person to review. It does not claim to find everything.

## Erasure flow

1. An action records the request and builds a plan. The plan shows counts per collection, holds and `keep` reasons.
2. A person approves the plan.
3. A resumable job applies it to live rows, drafts, revisions, trash, commit payloads, typed indexes, files and tables kept from removed plugins (EVO-08).
4. Search, vectors, caches, archives and plugins receive an erasure event and must confirm. A plugin that stores personal data outside collections must implement `privacy.subject` to be compatible.
5. A `subject.erased` webhook tells outside recipients, including data warehouses. We can prove that it was sent, not that they deleted.
6. A receipt lists what was removed, kept and still waiting.

Append-only collections (UCS-03) allow only this job to clear personal values. The entry and its amounts stay.

## Short-lived copies

| Data                          | Kept                          |
| ----------------------------- | ----------------------------- |
| Raw inbox messages            | 7 days                        |
| Webhook delivery attempts     | 30 days                       |
| Finished jobs / failed jobs   | 7 days / 30 days              |
| Rule and workflow run history | 90 days after the run ends    |
| Notification text             | 90 days                       |
| Export files                  | 7 days                        |
| Vectors                       | As long as their source field |

An erasure clears matching rows here at once where a subject ID is known. Otherwise the time limit applies, and the receipt says so.

## Backups

Backups are not edited. They expire after 35 days by default, and the receipt says so. Deleted file bytes are kept for the same time, under the same setting. An erasure ledger lists random subject IDs and sequence numbers, and is copied outside the database. At start, each database compares its last applied sequence with the ledger. If it is behind, it was restored, and it serves no traffic until the missing erasures are replayed.

This follows the European Data Protection Board (EDPB). Its [2026 report on erasure](https://www.edpb.europa.eu/system/files/2026-02/edpb_cef-report_2025_right-to-erasure_en.pdf) (pages 20 to 21) asks controllers to track requests and reapply them to restored systems.

## Destroying keys is not deletion

Destroying a key ("crypto-shredding") is only an extra measure (TRU-08). The EDPB [blockchain guidelines](https://www.edpb.europa.eu/system/files/2026-07/edpb_guidelines_202502_blockchain_v2_en.pdf), version 2.0 of July 2026, still class ciphertext as personal data. They note that a deleted key protects only while the algorithm holds and no copy of the key leaked (paragraph 51). They were written for blockchains, so applying them here is our reading. Keys kept in the same backup as the data defeat the purpose.

## Legal hold

A hold has a scope, reason, owner and review date. It stops retention and erasure for matching records. An erasure request then completes in part: held data is hidden from ordinary use, the reason is recorded, and the rest is erased. Ending the hold resumes the erasure. Only a separate permission can place or lift a hold.

## Data residency

Each workspace has a region. Each database, bucket, search index, backup target and AI provider declares one. The placement check refuses a mismatch (TRU-11). The control plane still holds global identities, such as email addresses. A tenant that needs those kept in region uses its own user system (IDN-01) or a regional deployment.

## Depends on

- TRU-02, DAT-13: changes come from the commit record.
- CON-09: feed positions order the sealer.
- BEH-03: sealing and erasure run as jobs.
- DAT-04: classes are part of the compiled model.
- TEN-03: residency starts in the workspace directory.
- IDN-01: separate user systems keep identities local.
- EVO-08: lists data kept from removed plugins.

## Affects

- DAT-13, DAT-24: the record is an envelope plus a payload, and revisions and trash are erasable.
- Operations: `reconcile` includes the ledger check (OPS-08).
- AI: context building must respect field classes.
- Foundation: plugins gain a `privacy.subject` contract.

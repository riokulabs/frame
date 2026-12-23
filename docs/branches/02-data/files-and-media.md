# Files and media

A file is a record that points to stored bytes which never change. Bytes reach users only after checks pass and an access decision is made. Numbers are proposed defaults.

[S-058](../../specs/S-058-keep-files-with-a-record.md) decides what people see: kinds, sizes, limits, errors, and who gets a file. This page is about how it works inside.

## Parts

| Part           | Role                                                                            |
| -------------- | ------------------------------------------------------------------------------- |
| core.file      | A normal record: name, size, checksum, detected type, state, owner, visibility  |
| Blob           | Immutable bytes under a generated key. Replacing a file creates a new blob      |
| Storage driver | A capability (FND-04). First-party drivers: S3-compatible and local disk        |
| Scanner        | An optional capability that answers `clean`, `infected` or `failed`             |
| Transformer    | A capability that makes image variants. Video and document previews are plugins |

Object keys have the form `<stage>/<workspace_id>/<blob_id>`. The user's file name is metadata and never part of a path. An isolated workspace can have its own bucket and credentials (TEN-02). Workspaces never share identical files, because that would reveal what another tenant holds.

## Upload flow

1. The client calls `file.beginUpload` with the target field, name, size and claimed type. The action checks access, the field's allowed types, the size and the workspace quota.
2. It creates a `pending` file and returns upload instructions for one staging key. They expire after 15 minutes and can be renewed. Bytes never pass through the 1 MB request body limit.
3. The client sends the bytes straight to storage.
4. The client calls `file.completeUpload`. The server checks the stored size and queues a job.
5. A worker reads the staged object, computes SHA-256, detects the type and runs the scanner.
6. The worker writes those same bytes to a new final key that the client never had a link for. The file becomes `ready`.

Step 6 closes a gap. A signed S3 link [works repeatedly until it expires and replaces what is there](https://docs.aws.amazon.com/AmazonS3/latest/userguide/using-presigned-url.html), so the client could swap a scanned object. The final object must therefore match the checksum that was scanned.

| State    | Meaning                                                                        |
| -------- | ------------------------------------------------------------------------------ |
| pending  | Upload started. Removed after 24 hours                                         |
| checking | A worker is inspecting it. A record may link to it, but nobody can download it |
| ready    | Usable                                                                         |
| rejected | Failed a check. The reason is kept, the bytes are deleted                      |

If a worker dies, the job repeats. Each run writes a new final key and only one can set `ready`.

## Large and interrupted uploads

The driver chooses how to resume.

- **S3-compatible:** multipart upload with a signed link per part. Files above 16 MB use it. Unfinished parts are aborted after 24 hours.
- **Local disk:** a framework endpoint accepts the bytes in pieces. It follows the IETF work on [resumable uploads for HTTP](https://datatracker.ietf.org/doc/draft-ietf-httpbis-resumable-upload/).

That document is not an RFC. Revision 16 (November 2026) is in working group last call and aims at Proposed Standard. It replaces an earlier draft from the tus project. We mark the endpoint unstable until the RFC is published. The older tus protocol is a plugin.

The default size limit is 100 MB per file, raised per field up to a deployment limit of 5 GB.

## Checking content

[OWASP](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html) treats the client's content type as untrusted and says a signature check is not enough alone. We therefore require three things:

- The kind is one that the field names.
- The detected signature agrees with it. Text formats have no signature, so they must be valid UTF-8.
- The scanner agrees, if the deployment sets `files.scan: required`. While the scanner cannot run, the file is not ready.

Without a scanner the file is marked `unscanned`, and the health check reports it. Archives are never unpacked automatically.

## Images

Variants are the sizes that a field names in the schema, such as `thumbnail`. URLs cannot ask for others. They are made after the check, and a new size starts a backfill job.

Image decoders are native code reading hostile input. Transforms run in a child process of a worker, with 30 seconds, 512 MB and no credentials. The [sharp](https://sharp.pixelplumbing.com/api-constructor) defaults are a sound base: it caps input near 268 million pixels, and its strictest failure setting is on. We lower the cap to 50 million and never enable `unlimited`. Variants carry no location data. If a transform fails, the original stays usable.

## Access and delivery

- **Attachment:** has exactly one owning record and field. Whoever can read that field can read the file. The original of a public picture is the exception: it needs the right to change the field ([S-058.3](../../specs/S-058-keep-files-with-a-record.md)).
- **Library file:** has rules of its own and can be used in many places. It comes with content, not with S-058.
- **Export file:** belongs to the person who asked and expires after seven days.

Private files are served through links that last five minutes. A link cannot be revoked, so the short life is the limit on misuse. Content stores file IDs, never links.

Only pictures can be public, and only in the sizes that the field names. Their address cannot be guessed. Once a field is no longer public, the app answers none of these addresses any more. Copies on the way may live on for a time.

No file is shown under the address of the app itself. Only known safe image, audio, video and PDF types display inline. SVG and HTML always download, because they can run scripts.

## Deletion and cleanup

File fields use an ordinary foreign key. Files inside nested content use the reference index and the record registry (DAT-10, DAT-17). The database therefore refuses to delete a file in use, even during a race. Drafts, releases and restorable versions count as uses.

- An attachment goes with its record, and comes back with it within 30 days ([S-058.5](../../specs/S-058-keep-files-with-a-record.md)).
- A library file is deleted only on request, and unused ones appear in a report.
- The bytes are removed only after the restore window, one setting shared with backups (OPS-08). The default is 35 days, and it can never be shorter than backup retention. Otherwise a restored database would point to missing files. An approved erasure removes them at once and is repeated after a restore.
- A weekly job lists storage and reports objects without records and records without objects.

## Local disk

Local disk suits one machine or a shared volume. Web and worker processes must see the same directory (FND-02). At first start the framework writes a storage ID to the directory and the database. A process that finds a different ID refuses to start, with `file.wrong_storage`. Drivers without signed links send bytes through the web process.

## Depends on

- DAT-10, DAT-17: reference rows that protect files in use.
- DAT-07, BEH-02, BEH-03: checks and deletions are repeatable jobs started after commit.
- TEN-02: decides the bucket, prefix and credentials.
- AUT-02: field access decides attachment access.
- OPS-08: backup retention sets how long deleted bytes stay.
- FND-04: drivers, scanners and transformers are capabilities.

## Affects

- OPS: backup must cover storage, and cleanup reports feed restore checks.
- TRU: scanning policy, erasure and the separate file origin.
- EXP: upload states and a usable `checking` display.
- SHR-01: storage quota and transform limits per workspace.
- DAT-37: archives carry files with their checksums.

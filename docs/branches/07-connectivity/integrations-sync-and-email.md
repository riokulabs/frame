# Integrations, sync, email and chat

An integration is a managed connection plus an inbox, and two-way sync is a three-way comparison for each field. These are plugins on public core interfaces (FND-03). Numbers are starting defaults.

## Connections

A connection links one workspace, or one member, to one outside account (CON-13).

| State            | Meaning                          | What happens                                   |
| ---------------- | -------------------------------- | ---------------------------------------------- |
| connected        | Last call worked                 | Normal                                         |
| degraded         | Repeated temporary errors        | Slower retries, owner sees a warning           |
| reauth\_required | Provider refused the credentials | Jobs pause and the owner is asked to reconnect |
| disabled         | Turned off                       | Credentials are deleted, links are kept        |

- Credentials are write-only secrets (TRU-01). A plugin receives a prepared HTTP client, not the token.
- OAuth uses PKCE. The `state` value is tied to the browser session, workspace and provider, and works once.
- Refresh starts at 80% of the token's life. One worker takes a lease on the connection, calls the provider outside any transaction, then saves the result. Others wait. Without the lease, two workers could spend the same one-time refresh token.
- If a worker dies after the provider replaced the token but before it was saved, the connection moves to `reauth_required`. This cannot be fully prevented.
- A provider adapter declares its rate limits, so calls wait in the job system instead of failing (BEH-03).

## Inbox

Incoming webhooks arrive at `/hooks/{endpoint}`.

1. Verify the signature on the exact bytes received. Limit the body to 1 MB.
2. Save the raw message with a unique key of connection and external event ID.
3. Answer `2xx`. A duplicate gets the same answer.
4. A job turns the message into actions, using a workspace service account (IDN-11).

The adapter must name the event ID. If the provider has none, the adapter must state how duplicates are recognized, or declare its action safe to repeat. Raw messages are kept for 7 days for replay, then deleted.

## Two-way sync

Each field mapping states a direction: `in`, `out` or `both`. The external ID lives in the core record registry (DAT-17). For every linked record the sync kit stores the remote version if there is one, and a hash of each field at the last sync (CON-14).

| Local since last sync | Remote since last sync   | Result                        |
| --------------------- | ------------------------ | ----------------------------- |
| Same                  | Changed                  | Copy in                       |
| Changed               | Same                     | Copy out                      |
| Changed               | Changed, same value      | Update the hash only          |
| Changed               | Changed, different value | Use the field's conflict rule |

The conflict rule is `local`, `remote` or `hold`. New `both` mappings must choose one. There is no "latest wins" option by default, because two systems' clocks cannot be compared safely.

**Echoes.** Writes made by a sync carry the connection as their origin, and the outgoing side skips changes with that origin. On the way in, a provider's origin marker is used where it exists. [Salesforce change events](https://developer.salesforce.com/docs/atlas.en-us.change_data_capture.meta/change_data_capture/cdc_event_fields_header.htm), for example, can carry the client ID of the app that made the change. The hash comparison catches the rest, including values the provider reformats after a write.

**Missed changes.** The same Salesforce header has gap and overflow types, which signal a change without its details. Any such event makes the kit read the whole remote record. A slow comparison of all linked records also runs weekly.

**Deletes.** A remote delete unlinks the local record and marks it by default. Copying deletes is a separate setting. A local delete or unlink leaves a marker, so the next sync does not create the record again.

**Merges.** A local merge moves its links to the surviving record. If both records had links to the same system, the merge is held for a person. A remote merge moves the link to the remote survivor.

**First load.** Save the current remote change position, load all records in pages, then apply changes from the saved position. Overlap is harmless because equal hashes do nothing.

## Email

| Topic                      | Rule (CON-15)                                                                                                                  |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Finding the thread         | Signed token in the reply address, then `In-Reply-To` and `References` against Message-IDs we sent. Subject text is never used |
| Duplicates                 | Mailbox, Message-ID and content hash together, since Message-ID alone is unsafe                                                |
| Sender                     | An address is a claim. It links to a member only if the receiving mail server's authentication result passes                   |
| Unknown sender on a thread | Added as an unverified participant with no access                                                                              |
| Automatic mail             | Marked `Auto-Submitted`. Never answered if the incoming message is marked automatic or has an empty return address             |
| Loops                      | One automatic reply per address and thread in 7 days, plus the core's chain limit                                              |
| Bulk mail                  | One-click unsubscribe headers under [RFC 8058](https://www.rfc-editor.org/rfc/rfc8058.html), covered by the DKIM signature     |
| Bounces                    | A permanent failure stops mail to that address. Temporary failures retry for 48 hours                                          |

The automatic mail rules follow [RFC 3834](https://www.rfc-editor.org/rfc/rfc3834.html), which also suggests the 7-day period for absence replies. Sending domains must pass a DNS check for SPF, DKIM and DMARC before use. Mail to customers goes through a provider, not directly from the application.

## Chat

A chat connector has a small contract: verify a request, send, edit, reply in a thread and return an external message ID. A person links a chat account by signing in, never by matching a display name or email. Commands and buttons run actions as the linked member. An unlinked person can only start the linking step.

## Depends on

- TRU-01: credentials and signing keys.
- BEH-02, BEH-03, BEH-05: outbox, jobs, origin and chain depth.
- DAT-06, DAT-13, DAT-17: versions, field differences and external IDs.
- IDN-11: service accounts belong to the workspace and have their own roles.
- IDN-02: chat and email people map to members.
- FND-04: provider adapters are capabilities.

## Affects

- DAT-17: the registry also needs a marker for deliberately unlinked records.
- EXP: screens for connections, held conflicts and link history.
- AIN: provider keys for AI models use the same connection record.
- TRU: raw inbox messages need retention and erasure rules.

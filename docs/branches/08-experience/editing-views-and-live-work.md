# Editing, views and live work

A form sends only the fields that changed, plus the version it started from. If someone else saved first, the person sees both values and chooses. Nothing is overwritten silently (EXP-09).

## Saving a record

| Step          | Behavior                                                                                                                  |
| ------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Open          | Load the record and keep its version as the base                                                                          |
| Edit          | Track changed fields by stable ID. Store unsaved text in the browser, keyed by user, workspace and record                 |
| Save          | Send the changed fields with the base version (DAT-06). A tag or counter change by others does not make it stale (DAT-19) |
| Success       | The reply's version becomes the new base                                                                                  |
| 412           | Fetch the current record and compare three copies: base, mine, theirs                                                     |
| 422           | Place each error beside its field using the pointer in the error                                                          |
| No connection | Keep the text, show "not saved", and let the person retry                                                                 |

After a 412, fields changed only by the other person are taken in. If no field was changed by both, the form offers one-click "save with their changes". If a field was changed by both, the person picks a value. The form never resends without a click, because two valid edits can be wrong together.

Browser copies are removed after 7 days and on sign-out. Secret fields are never stored there (TRU-01).

Optimistic display is used only for small, reversible operations: adding a tag, assigning, moving a card, marking as read. These use add and remove operations where they exist. The screen rolls back and announces the reason on failure. Creating, deleting, publishing and actions with outside effects always wait for the server.

## Field editors

An editor receives `value`, `onChange`, `field`, `errors`, `readOnly` and `path`. It never fetches or saves the record itself. Text, number, date, choice, relation, file, JSON, component, block list and rich text ship with the admin.

- **Relations** search on the server and show 20 results. A target that is missing and one that is forbidden look the same.
- **Block lists** give each block a permanent ID. A save sends an ordered list of operations addressed by that ID: insert, move, remove and set. It carries the base version and is applied whole or not at all. Merge patch is used only for ordinary fields, because it replaces complete lists.
- **Large forms** draw collapsed groups only when opened.

Rich text is stored in our own documented JSON format, not in the editor's (EXP-10). It is a tree of typed blocks with marked text and references. The format is part of the schema, so it can be checked on the server without a browser. The editor is an adapter. ProseMirror is the first choice, because its documents must obey a declared schema. A prototype against Lexical decides.

Pasted content is reduced to allowed blocks and marks, and the person is told what was removed. Unknown blocks, such as those of a removed plugin, are kept and shown as locked boxes.

## Saved views and dashboards

A view stores a condition, columns, sort, grouping and layout. Conditions use the shared language (DAT-11), and columns use field IDs. Views belong to a person, a role or the workspace. An application can ship views as files.

If a view uses a field that no longer exists, it opens with an error on that part. It does not drop the filter, because that would show more records than intended. Sharing a view never shares access: each viewer's own rules apply.

A dashboard is a grid of widgets. Each has one declared query with a time limit and row limit from the workspace budget (SHR-01). A slow widget fails alone. Default refresh is 60 seconds and stops in a hidden tab.

## Bulk work

- Up to 100 selected records run in one request.
- More, or "all that match", run as a background batch whose matching IDs are fixed at the start (BEH-09).
- The person first sees a dry run: the count, the first 20 records and how many are not allowed.
- Results are kept per item, and failures can be retried as a new selection.

[S-063](../../specs/S-063-change-many-records-in-one-go.md) decides the limits and the results.

Each record is checked again when it is changed. The screen says so.

## Live updates and presence

The server sends signals with a record ID and version (CON-12). They contain no values, so no field rule can be missed. The client refetches what is on screen, at most once per second per query. A list being read does not jump: it shows "3 new". An open form shows who changed what and keeps the typed text.

If the connection fails, the admin polls visible queries every 30 seconds.

Signals are part of the core. Presence is a plugin (EXP-14). It sends a heartbeat every 15 seconds and expires after 45. It shows who is viewing or editing and never blocks anyone. [Payload](https://github.com/payloadcms/payload/blob/c3bb921197a77055b2870b1f63206c935adb3893/docs/admin/locked-documents.mdx) takes the other route, with a lock that expires after 5 minutes by default. We avoid that because versions already protect the data.

## Depends on

- DAT-06: every edit names a version.
- DAT-10: blocks and rich text are validated JSON.
- DAT-11: views and conditional fields share one language.
- BEH-09: bulk work fixes its targets and reports per item.
- CON-12: live signals carry no values.
- DAT-19: only replaced values make an edit stale.
- TRU-01: secret values stay out of browser storage.

## Affects

- CON-02, DAT-10: nested edits need an action that takes an operation list.
- DAT-10: the rich text format becomes a core specification.
- SHR-01: dashboards and polling count against workspace limits.

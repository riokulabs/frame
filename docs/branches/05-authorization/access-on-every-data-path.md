# Access on every data path

Access must give the same answer whether a record is opened, listed, counted, searched, joined or changed in bulk. One compiled rule per record type is attached to all of these paths.

## Related records

A related record is protected by its own type, not by the record that points to it.

| Case                                        | Result                                                      |
| ------------------------------------------- | ----------------------------------------------------------- |
| One related record, readable                | Returned with its readable fields                           |
| One related record, not readable or missing | { "unavailable": true }                                     |
| Many related records                        | Unreadable ones are left out, and totals leave them out too |
| Filter through a relation                   | Matches only through records the user can read              |
| Sort by a related field                     | Unreadable values sort as empty                             |

The marker is the same for a hidden and a deleted target, so it does not say which. Without it, an editor would see an empty field and might overwrite the link. Sending the marker back unchanged keeps the link.

**Changing relations.** Adding a link needs update access to the field and read access to the target. An unreadable target gives the same error as one that does not exist. When the link is stored on the other record, that record needs update access. Replacing a whole list changes only the links the user can see. Hidden links stay.

## Counts and totals

- Counts, facets and totals use the same rule as the list, so they never include hidden records.
- Filtering, sorting, grouping, minimum, maximum and sum need a field that the user can read on **every** record of the type. A field that is only sometimes readable is refused (DAT-20).
- A user with aggregate access to a small set can still infer a value by comparing two totals. The core does not add noise or minimum group sizes. Sensitive reporting needs a restriction on aggregate actions.

A count over conditional rules is the slowest common operation, as the page Freshness and speed explains. Lists therefore return "has more" by default, and exact totals must be requested.

## Search

Database search applies the rule in the same query.

An external engine works in three steps:

1. The query carries the workspace and coarse filters, such as team IDs, to reduce waste.
2. The engine returns record IDs, more than the page needs.
3. SQL checks those IDs with the full rule and loads the page.

- The engine is never the authority. Its copy of access data may be old.
- Search covers only fields the user can read on every record of the type. Matching on a sometimes-hidden field would reveal its content.
- Highlights are built from returned fields only.
- Totals are labeled as estimates. They are left out unless the engine received the full access rule, because they could otherwise count hidden records.
- If too few results survive after three rounds, the page is short and says so.

## Bulk actions

A bulk action is many small decisions, not one large one.

| Property            | Behavior                                                                       |
| ------------------- | ------------------------------------------------------------------------------ |
| Selection by ID     | Up to 1,000 per request. Hidden IDs report "not found"                         |
| Selection by filter | Runs once with the user's own access. The matching IDs are then fixed (BEH-09) |
| Execution           | Each batch repeats the full rule in its `UPDATE` or `DELETE`                   |
| Result              | One outcome per item                                                           |
| All or nothing      | Optional, up to 500 records in one transaction                                 |
| Large jobs          | Run in a worker as the user who started them                                   |

A person needs permission for the action itself. The `bulk` permission is separate and can be withheld. A preview returns the count and a sample before anything changes. Access is checked again at each batch, so removing someone's role stops the rest of their job.

## Exports, files, events and history

- **Exports** run as the person who asked. The file belongs to them and expires after seven days.
- **Files** use a short-lived link, created after the owning record passes its rule. The default is five minutes.
- **Live updates** carry only an ID and version. The client reads the record again, which applies the rule.
- **Webhooks** run as the service account that owns them, so payloads contain only what it can read.
- **History** applies today's rule to the current record. Fields the reader cannot see are removed from old versions too.
- **Validation errors** can reveal hidden data. A unique-value conflict with an unreadable record says the value is not available, and nothing about the record.

## Asking about access without a record

Other parts need to know the shape of a person's access before they read anything. The compiled plan answers three questions:

| Question                          | Answer                                                     | Used by                           |
| --------------------------------- | ---------------------------------------------------------- | --------------------------------- |
| What can I do with this type?     | For each action and field: always, sometimes or never      | Menus, forms, search              |
| Which fields decide "sometimes"?  | A list of fields and relations                             | Search indexes, forms, cache keys |
| What can I do with these records? | Allowed actions and fields, for up to 200 IDs in one query | Detail pages, row actions         |

These answers are hints for display and planning. The server decides again on every action.

## Cached responses

A cached response is keyed by workspace, plan, access parameters and record versions. Two people share an entry only when their rules and values are the same. Public content usually has one entry, because every visitor has the same role.

## Contract test

The suite builds random records, roles and conditions. For each principal it computes the correct set in memory, then checks that:

- reading, listing, counting, searching, exporting and bulk selection all give that same set;
- no hidden ID, value or count appears anywhere in the response, including errors;
- both databases agree.

Every plugin that adds a data path must run it.

## Depends on

- AUT-02: one compiled rule per type.
- AUT-04: shared records join as another grant source.
- DAT-06, DAT-20: versions protect writes, and the query format sets the refusals.
- DAT-10: links inside nested content follow the same relation rules.
- BEH-03: large bulk jobs run in workers.

## Affects

- BEH-09, DAT-35: bulk work and search both check access again.
- Data: search asks which field groups are always readable.
- Connectivity: webhooks and live updates send little by default.
- Experience: forms must show restricted fields as locked, not empty.
- Shared rules: totals and exports count toward workspace limits.

# RFC 1: Schema files and the merged model

**Status:** Accepted on December 22, 2026. **Builds on:** DAT-03, DAT-04, DAT-05, DAT-16, DAT-42, FND-13.

Each collection has its own JSON file. The compiler merges your files with those of every enabled plugin into one model, and everything else is generated from that model.

_How schema files become one model: many small files become one model, and everything is generated from it_

```mermaid
flowchart LR
  A["Your schema files<br/>ticket, message, customer, team"] --> M
  B["The csat plugin adds<br/>a survey collection, a score field on ticket"] --> M
  M["Merge<br/>check files, combine, check it all"] --> O["One model<br/>with owners and a hash"]
  O --> T["Tables, migration"]
  O --> R["REST and MCP"]
  O --> Y["TypeScript types"]
  O --> S["Admin screens"]
```

## The problem

Tables, APIs, types, access rules and AI tools must agree about what a ticket is. If each is written by hand, they drift. If one huge file describes everything, every change conflicts and nobody knows who owns what.

## A collection file

This is `schema/ticket.json`:

```
{
  "format": 1,
  "id": "col_ticket01",
  "name": "ticket",
  "plural": "tickets",
  "scope": "workspace",
  "title": "subject",
  "fields": [
    { "id": "fld_tk_num", "name": "number", "type": "number", "unique": true },
    { "id": "fld_tk_sub", "name": "subject", "type": "string", "max": 200, "required": true },
    { "id": "fld_tk_pri", "name": "priority", "type": "enum", "options": ["low", "normal", "high"], "default": "normal" },
    { "id": "fld_tk_req", "name": "requester", "type": "relation", "target": "customer", "required": true, "onDelete": "restrict" },
    { "id": "fld_tk_tea", "name": "team", "type": "relation", "target": "team", "onDelete": "unlink" },
    { "id": "fld_tk_asg", "name": "assignee", "type": "relation", "target": "core.member", "onDelete": "unlink" },
    { "id": "fld_tk_res", "name": "resolution", "type": "text" },
    {
      "id": "fld_tk_sta", "name": "status", "type": "state", "initial": "open",
      "states": [
        { "id": "st_open", "name": "open", "category": "active" },
        { "id": "st_wait", "name": "waiting", "category": "waiting" },
        { "id": "st_done", "name": "closed", "category": "done", "effects": ["locked"] }
      ],
      "transitions": [
        { "action": "wait", "from": ["open"], "to": "waiting" },
        { "action": "close", "from": ["open", "waiting"], "to": "closed", "require": ["resolution"] },
        { "action": "reopen", "from": ["waiting", "closed"], "to": "open" }
      ]
    }
  ],
  "indexes": [["team", "status", "updatedAt"], ["requester", "createdAt"]]
}
```

| Key              | Meaning                                                      |
| ---------------- | ------------------------------------------------------------ |
| format           | Version of the file format, so old files can be upgraded     |
| id               | Permanent. Never shown to users, never reused                |
| `name`, `plural` | Used in code and in addresses. Both can change               |
| scope            | `workspace` or `global`. There is no default                 |
| title            | The field shown when another record links here               |
| mode             | `normal`, or `append-only` for records that are never edited |

Every record also gets `id`, `version`, `createdAt`, `createdBy`, `updatedAt` and `updatedBy`. A file cannot declare a field with one of these names.

`message.json` shows an append-only collection:

```
{
  "format": 1,
  "id": "col_message1",
  "name": "message",
  "plural": "messages",
  "scope": "workspace",
  "mode": "append-only",
  "fields": [
    { "id": "fld_ms_tic", "name": "ticket", "type": "relation", "target": "ticket", "required": true, "onDelete": "cascade" },
    { "id": "fld_ms_bod", "name": "body", "type": "text", "required": true },
    { "id": "fld_ms_int", "name": "internal", "type": "boolean", "default": false }
  ],
  "indexes": [["ticket", "createdAt"]]
}
```

## Two field types this RFC adds

Both are now in the field catalog (DAT-44, BEH-18).

| Type   | Behavior                                                                                                                       |
| ------ | ------------------------------------------------------------------------------------------------------------------------------ |
| number | A rising number per workspace, set by the system. It may have gaps                                                             |
| state  | States, transitions and their effects. Each transition becomes an action, such as `ticket.close`. No other write can change it |

A transition's `require` list becomes extra input for its action. `ticket.close` therefore accepts `resolution`, and refuses if it is empty in both the input and the record.

## What a plugin adds

A plugin ships files in the same format. Its own collection carries its key as a prefix:

```
{
  "format": 1,
  "id": "col_csat_srv",
  "name": "csat.survey",
  "plural": "surveys",
  "scope": "workspace",
  "fields": [
    { "id": "fld_cs_tic", "name": "ticket", "type": "relation", "target": "ticket", "required": true, "unique": true, "onDelete": "cascade" },
    { "id": "fld_cs_sco", "name": "score", "type": "integer", "min": 1, "max": 5 },
    { "id": "fld_cs_com", "name": "comment", "type": "text", "personal": true },
    { "id": "fld_cs_ans", "name": "answeredAt", "type": "datetime" }
  ]
}
```

A second kind of file adds fields to someone else's collection:

```
{
  "format": 1,
  "extends": "ticket",
  "fields": [
    { "id": "fld_cs_tsc", "name": "score", "type": "integer", "managed": true }
  ]
}
```

The merged field is called `csat_score`. The plugin writes only `score`, and the compiler adds the prefix.

`"managed": true` means that only the plugin that owns the field may write it (DAT-46). [RFC 3](./0003-actions.md) explains why this is needed.

## Merging

1. Read every file from the schema source.
2. Read the schema files inside each enabled plugin, in lock file order.
3. Check each file against its format.
4. Combine them. Record the owner of every collection and field.
5. Check the whole: every target exists, no ID or name is used twice, closed collections were not extended.
6. Derive the other side of each relation.
7. Write the model and its hash.

The result has a fixed order, so the same files always give the same hash. A failure stops the build, and nothing is half applied.

## What a clash looks like

```
error schema.duplicate_id
  fld_tk_sub is used twice.
    schema/ticket.json            fields[1]  "subject"
    schema/customer.json          fields[2]  "nickname"
  An ID must be unique. Was this field copied?
  Fix: give the newer field a new ID with  fw schema new-id
```

## Rules

- A rename changes `name` and keeps `id`. Data, rules and saved views follow the ID.
- One side owns a relation. The other side is never written down.
- Unknown keys are errors, so a typing mistake cannot be ignored silently.
- A plugin can add, but never change or remove, what it does not own.

## Rejected

- **One file for everything.** Constant merge conflicts and no clear owner.
- **Schema written in TypeScript.** The visual builder could not edit it safely, and reading it would mean running code.
- **Matching fields by name.** A rename would look like a removal plus an addition, and lose data.

## Open

- Nothing. Stored rules use the state's ID, as they do for fields, so a state can be renamed safely.

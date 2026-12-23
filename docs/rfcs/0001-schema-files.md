# RFC 1: Schema files and the merged model

**Status:** Accepted on December 22, 2026. Fields that a plugin adds to another collection stand in its table, 20 at most unless the app says more ([ADR 4](../decisions/adr/0004-added-fields-are-columns-with-a-limit.md)). **Builds on:** DAT-03, DAT-04, DAT-05, DAT-16, DAT-42, FND-13.

This RFC shows the idea. RFC 13 has the exact rules for checking and merging, and S-020 has every key and limit. Where they differ from this page, they count.

Each collection has its own JSON file. The compiler merges your files with those of every enabled plugin into one model, and everything else is generated from that model.

_How schema files become one model: many small files become one model, and everything is generated from it_

```mermaid
flowchart LR
  A["Your schema files<br/>ticket, message, customer, team"] --> M
  B["The csat plugin adds<br/>a survey collection, a skip field on ticket"] --> M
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
        { "action": "close", "from": ["open", "waiting"], "to": "closed", "require": ["resolution"], "event": "closed" },
        { "action": "reopen", "from": ["waiting", "closed"], "to": "open" }
      ]
    }
  ],
  "indexes": [["team", "status", "updatedAt"], ["requester", "createdAt"]]
}
```

| Key              | Meaning                                                               |
| ---------------- | --------------------------------------------------------------------- |
| format           | Version of the file format, so old files can be upgraded              |
| id               | Permanent. Never shown to users, never reused                         |
| `name`, `plural` | Used in code and in addresses. Both can change                        |
| scope            | `workspace` or `global`. There is no default                          |
| title            | The field shown when another record links here                        |
| mode             | `normal`, or `append-only` for records that are never edited          |
| extendable       | Whether others may add fields. True, unless the mode is `append-only` |

Every record also gets `id`, `version`, `createdAt`, `createdBy`, `updatedAt` and `updatedBy`. A file cannot declare a field with one of these names.

A field also says with `personal` whether it holds data about a person. The examples leave it out to stay short. Merging then gives a warning, and the field counts as personal.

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

A transition's `require` list becomes extra input for its action. `ticket.close` therefore accepts `resolution`, and refuses if it is empty in both the input and the record. Its `event` is the word for what happened: `ticket.closed`. Without it, the transition has no event of its own. An action cannot be called `create`, `read`, `update`, `delete` or `restore`.

## What a plugin adds

A plugin ships files in the same format, in a folder `schema/` beside its manifest. The manifest lists the collections, and a difference is an error. Its own collection carries its key as a prefix:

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

A second kind of file adds fields to someone else's collection. **This does not work yet:** the check refuses such a file.

```
{
  "format": 1,
  "extends": "ticket",
  "fields": [
    { "id": "fld_cs_skp", "name": "skip", "type": "boolean", "default": false }
  ]
}
```

The merged field is called `csat_skip`. The plugin writes only `skip`, and the compiler adds the prefix. Whoever has a role that names this field can set it (S-025.3), and that ticket gets no survey. The person who handled it badly could do so too, so an app that minds does not name it in their role (RFC 4).

Such a field is an ordinary field of the ticket. A value that the plugin keeps about the ticket, such as the score, stays in the plugin's own collection (DAT-46, ADR 3). [RFC 3](./0003-actions.md) says why.

## Merging

1. Read every file from the schema source.
2. Read the schema files inside each enabled plugin, in the order of their package names.
3. Check each file against its format.
4. Combine them. Record the owner of every collection and field.
5. Check the whole: every target exists, no ID of one owner and no name is used twice, no two names give the same table or column, closed collections were not extended.
6. Derive the other side of each relation.
7. Write the model and its hash.

The result has a fixed order, so the same files always give the same hash. One run reports every mistake. With any of them there is no model, and nothing is half applied.

## What a clash looks like

```
error schema.duplicate_id
  fld_tk_sub is used twice: for "nickname" and for "subject".
  Where: schema/customer.json: fields[2].id
  Where: schema/ticket.json: fields[1].id
  Fix: give the newer one a new ID.
```

## Rules

- A rename changes `name` and keeps `id`. Data, rules and saved views follow the ID.
- An ID counts together with its owner: the app, or the key of a plugin. Two plugins may use the same one.
- One side owns a relation. The other side is never written down.
- Unknown keys are errors, so a typing mistake cannot be ignored silently.
- A plugin can add, but never change or remove, what it does not own.

## Rejected

- **One file for everything.** Constant merge conflicts and no clear owner.
- **Schema written in TypeScript.** The visual builder could not edit it safely, and reading it would mean running code.
- **Matching fields by name.** A rename would look like a removal plus an addition, and lose data.

## Open

- Nothing. Stored rules use the state's ID, as they do for fields, so a state can be renamed safely.

## Changes

- 2026-12-22: managed fields are gone, because their test failed (DAT-46, ADR 3). The example of an added field is now `skip`.
- 2026-12-22: a transition names its event; five names for actions are reserved; IDs count together with their owner; names of tables and columns are compared too; the order is that of the package names. S-020 and S-021 settled this.
- 2026-12-22: where a plugin's schema files are, and the form of the error, as in RFC 8.

# Schema

Every application has one source of truth for its schema (DAT-03). JSON files in Git are the default, and the only source in version 1. A database source comes later as a choice for each application.

```
schema/ticket.json          # owned by the builder, also hand-editable
access/roles.ts             # roles, restrictions, attributes
collections/ticket.ts       # hooks, computed fields
migrations/20261222T1415Z_add_assignee.ts  # generated, reviewed, committed
.generated/types.ts         # derived from the JSON
```

```json
{
  "format": 1,
  "id": "col_8f2k",
  "name": "ticket",
  "plural": "tickets",
  "scope": "workspace",
  "fields": [
    { "id": "fld_a1x9", "name": "subject", "type": "string", "required": true, "personal": true },
    { "id": "fld_c7m2", "name": "assignee", "type": "relation", "target": "core.member", "personal": true }
  ]
}
```

[S-020](../../specs/S-020-read-the-schema-files.md) has every key and limit, and [S-021](../../specs/S-021-one-model-from-all-schema-files.md) says how the files become one model.

## Where the schema lives

The compiler never reads files directly. It asks a schema source for one sealed version, with its hash (DAT-42). Everything after the compiler works the same with either source.

|                    | Files in Git (version 1)         | Database (later)                                    |
| ------------------ | -------------------------------- | --------------------------------------------------- |
| Who edits          | Developers, or the local builder | People with permission, in the running application  |
| Where an edit goes | JSON files on a branch           | A new saved version in the control plane            |
| Review             | Pull request                     | A review step that shows the migration and its cost |
| Applying it        | A normal deploy                  | A separate step, with no code deploy                |
| Plugin schemas     | From the installed package       | From the installed package                          |

For the database source (DAT-43):

1. Saving an edit changes no table. It creates a new version based on the current one.
2. The apply step generates the migration, checks it, and runs it with the same journal and safety rules as a deploy.
3. A version is refused if it removes a field that a hook, policy or plugin names.
4. Processes switch to the new version when the step completes.
5. An application moves between sources by exporting one and importing it into the other. It never has two sources at once.

Installing a plugin stays a deploy with either source, because a plugin brings code (FND-15).

## Rules

- **Stable IDs.** Renaming a field keeps its ID. Only the name in the model changes. The column keeps its original name, so an older release still works during a deploy. Permissions, rules and saved views refer to the ID. Names in the database follow fixed rules (DAT-45).
- **Explicit scope.** Every collection is `workspace` or `global`. There is no default.
- **One owner per relation.** The inverse side is derived, so two files cannot disagree.
- **Deterministic output.** One file per collection with a fixed key order keeps diffs small.
- **One internal model (IR).** The files compile to an IR that drives SQL, validation, OpenAPI, types, MCP and the admin.
- **Known owners.** Plugins can add collections and fields. The IR records who owns each one, any older names, and whether its data is kept after the plugin is removed. The application generates one migration history for all of them.

## Schema builder

The builder sends typed operations such as `addField` and `renameField` to a `SchemaWriter`:

1. **Filesystem writer, for local development.** It writes the JSON, updates one pending migration and the types, applies them to the development database and reloads. The pending migration is sealed before merge and records the hash of the schema it starts from.
2. **Git writer, for hosted use.** It comes after version 1. It commits to a branch and opens a pull request. CI tests it and a normal deploy applies it.

Each save carries the hash of the file it was based on and is rejected if that file has changed. Each loss of data needs a yes of its own ([S-023.3](../../specs/S-023-plan-a-migration.md)). CI replays every migration on an empty database and fails if the result differs from the schema files.

## Runtime fields

These come after version 1 (DAT-14). Version 1 lets customers add nothing to a running application.

The design stays on record: a collection opts in, field definitions are workspace data, and values are validated JSON. Typed index tables make them usable in filters, rules and permissions. The first form has no relations.

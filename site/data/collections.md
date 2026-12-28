# Collections and fields

A collection is a kind of record, such as invoices. One JSON file in `schema/` describes it, and becomes a table, types in your editor, addresses over REST and rights for your roles.

```json title="schema/customer.json"
{
  "format": 1,
  "id": "col_customer",
  "name": "customer",
  "plural": "customers",
  "scope": "workspace",
  "fields": [
    { "id": "fld_customer_name", "name": "name", "type": "string", "max": 120, "required": true, "personal": true },
    { "id": "fld_customer_number", "name": "code", "type": "string", "max": 20, "unique": true, "personal": false },
    { "id": "fld_customer_counted", "name": "number", "type": "number", "personal": false },
    { "id": "fld_customer_since", "name": "since", "type": "date", "personal": false },
    {
      "id": "fld_customer_kind",
      "name": "kind",
      "type": "enum",
      "options": ["person", "company"],
      "default": "company",
      "personal": false
    }
  ],
  "indexes": [["kind", "since"]]
}
```

After each change in `schema/`, the tables have to follow: [plan a migration](./migrations.md).

You now have:

- **`data.customer`** in your code, with the type of each field
- **the actions** `customer.create`, `customer.update`, `customer.delete` and `customer.restore`
- **the rights** of the same names, and `customer.read`. Nobody has them until a [role](../getting-started.md#say-who-may-use-it) allows it
- **the addresses** below `/api/v1/customers`

## Names and IDs

**The `id` never changes, the `name` can.** You make up each `id` once: `col_` for a collection, `fld_` for a field, and then small letters, digits and underscores. If you rename a field and keep its `id`, its data stays. With another `id`, the old field is gone and a new one has come. A field that you copied needs an `id` of its own.

| What                 | Form                                                       | Example       |
| -------------------- | ---------------------------------------------------------- | ------------- |
| Name of a collection | Small letters, digits and `_`, 40 characters at most       | `credit_note` |
| Name of a field      | Letters and digits, beginning with a small one, 40 at most | `sentAt`      |
| ID                   | 64 characters at most                                      | `fld_sent_at` |

These fields are there in every record, and their names are taken: `id`, `version`, `createdAt`, `createdBy`, `updatedAt` and `updatedBy`. So are `workspace`, `workspaceId`, `editVersion`, `expectedEditVersion`, `restricted` and `moreHidden`.

## The collection

| Key          | Values                      | Default    | What it does                                                                                                         |
| ------------ | --------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------- |
| `format`     | `1`                         | needed     | The version of this kind of file                                                                                     |
| `id`         | `col_…`                     | needed     | See above                                                                                                            |
| `name`       | text                        | needed     | In code and in roles: `data.customer`                                                                                |
| `plural`     | text                        | needed     | In addresses: `/api/v1/customers`                                                                                    |
| `scope`      | `"workspace"` or `"global"` | needed     | `workspace`: each company has its own records. Take this one. `global`: all share them, and no app can write one yet |
| `fields`     | list                        | needed     | See below                                                                                                            |
| `title`      | name of a field             | none       | What is shown where another record points to this one                                                                |
| `mode`       | `"normal"`, `"append-only"` | `"normal"` | `append-only`: a record is never changed, such as an entry in a cash book                                            |
| `indexes`    | lists of 1 to 8 fields      | none       | For questions that take long. Relations and unique fields have one already                                           |
| `takes`      | list                        | none       | [Book something once](./booking.md)                                                                                  |
| `extendable` | `true` or `false`           | `true`     | Whether a plugin may add fields. Never with `append-only`                                                            |

## Every field

| Key        | Default           | What it does                                                                                                                  |
| ---------- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `id`       | needed            | See above                                                                                                                     |
| `name`     | needed            | In code and in answers                                                                                                        |
| `type`     | needed            | See below                                                                                                                     |
| `required` | `false`           | It cannot be empty. Without it, the value can be `null`                                                                       |
| `default`  | none              | The value of a new record that does not give one                                                                              |
| `unique`   | `false`           | No two records of a company have the same value. Only in a new collection, see [migrations](./migrations.md#what-is-possible) |
| `personal` | treated as `true` | Whether it holds data about a person. Say it for each field. For free text, `true`: people write names there                  |

`personal` keeps such a field out of addresses: over REST, it cannot stand behind the `?`, because servers keep addresses in their logs.

## Types

| Type            | Value in your code                                        | Settings                                   | `unique` |
| --------------- | --------------------------------------------------------- | ------------------------------------------ | -------- |
| `string`        | `string`                                                  | `max`: 1 to 512, 512 without it            | yes      |
| `text`          | `string`, up to 1,000,000 bytes                           |                                            | no       |
| `integer`       | `number`                                                  | `min`, `max`                               | yes      |
| `number`        | `number`. It counts up by itself: 1, 2, 3                 |                                            | always   |
| `bigint`        | `string`, a whole number of 64 bits                       |                                            | yes      |
| `decimal`       | `string`, exact: `"12.50"`                                | `precision`, up to 38, and `scale`: needed | yes      |
| `float`         | `number`                                                  |                                            | no       |
| `boolean`       | `boolean`                                                 |                                            | no       |
| `enum`          | one of the texts                                          | `options`: needed                          | yes      |
| `date`          | `"2026-02-01"`                                            |                                            | yes      |
| `time`          | `"08:00:00"`                                              |                                            | yes      |
| `datetime`      | `"2026-02-01T08:00:00.000Z"`, always in UTC               |                                            | yes      |
| `zonedDatetime` | `{ local: "2026-02-01T08:00:00", zone: "Europe/Berlin" }` |                                            | no       |
| `period`        | `{ start, end }`, two times. `end` can be `null`          |                                            | no       |
| `money`         | `{ amount: "120.0000", currency: "EUR" }`                 | See [Amounts of money](./money.md)         | no       |
| `relation`      | the ID of another record                                  | `target`: needed, `onDelete`               | yes      |
| `state`         | the name of a state                                       | See [States](./states.md)                  | no       |

- **Take `number` for the number of a ticket or a customer.** Nobody can enter or change it. Each company counts by itself, and it works only in a new collection.
- **Take `zonedDatetime` for what is planned at a place,** such as an appointment, and `datetime` for what has happened. Both can be sorted, listed after a moment and stand in an index. If a country changes its clocks, the appointment stays at 8, but until somebody changes its time it can stand an hour wrong in a list.
- **Take `decimal` or `money` for what you add up,** never `float`.
- **`string` counts characters, and `text` bytes.** Both can have line breaks.
- **Give each `string` a `max` if you need many of them.** One collection takes 192 with a `max` of 64, 126 with 128, 63 with 256, and 31 without one, and a `text` takes nearly nothing of that room. The column gets one of these four sizes, and an index has room for more texts if they are short.

`json`, `file`, `secret` and `richText` are [not there yet](../not-there-yet.md#data).

## What happens to a mistake

`npx fw-dev check` reads all files and starts nothing. It names every mistake with its place and what you can write there:

```text
error schema.unknown_collection
  "customers" is no collection. These are the collections: "core.member", "customer", "invoice", "ticket".
  Where: schema/invoice.json: fields[5].target
  Fix: write one of these, or enable the plugin that brings it.
```

| `code`                      | When                                                        |
| --------------------------- | ----------------------------------------------------------- |
| `schema.invalid_value`      | A value that cannot stand there. The message says what can  |
| `schema.reserved_name`      | A name that the framework or JavaScript uses itself         |
| `schema.unknown_collection` | A relation points to a collection that is not there         |
| `schema.personal_not_set`   | Only a warning: a field does not say whether it is personal |

## Coming from Prisma or TypeORM

| There                               | Here                                     |
| ----------------------------------- | ---------------------------------------- |
| `model Customer { … }`, `@Entity()` | `schema/customer.json`                   |
| `@id @default(uuid())`              | Every record has an `id`                 |
| `createdAt`, `@updatedAt`           | Every record has them, and who did it    |
| `companyId` in each table           | `"scope": "workspace"`                   |
| `String?`                           | A field without `required`               |
| `enum`                              | `"type": "enum"`                         |
| `@@index([kind, since])`            | `"indexes": [["kind", "since"]]`         |
| `@map("old_name")`                  | Not needed: rename it, and keep the `id` |

## Related

- [States](./states.md) · [Amounts of money](./money.md) · [Migrations](./migrations.md)
- [Saving](./saving.md): create and change records
- Reference: [Types of fields](../reference/field-types.md) · [`fw-dev check`](../reference/cli/check.md)

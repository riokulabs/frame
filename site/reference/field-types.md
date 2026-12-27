<!-- Made from the code by: node scripts/reference/write.ts. Change the code or scripts/reference/texts/, and run it. -->

# Types of fields

What `type` can be in a file in `schema/`. Every field also has `id` and `name`, and says with `personal` whether it holds data about a person. All but `number`, `state` and `relation` take a `default`, and all but `number` and `state` take `required`.

A field without `required` can be `null`.

| Type            | Needed                             | Optional               | What it is                                                                                                                                                                |
| --------------- | ---------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `string`        |                                    | `unique`, `max`        | A short text: `string` in your code. `max` counts characters, up to 512, and 512 without it.                                                                              |
| `text`          |                                    |                        | A long text, up to 1,000,000 bytes: `string` in your code.                                                                                                                |
| `integer`       |                                    | `unique`, `min`, `max` | A whole number: `number` in your code. `min` and `max` limit it.                                                                                                          |
| `decimal`       | `precision`, `scale`               | `unique`               | An exact number: a `string` in your code, such as `"12.50"`. `precision` is how many digits it has in all, up to 38, and `scale` how many of them stand behind the point. |
| `bigint`        |                                    | `unique`               | A whole number of 64 bits: a `string` in your code.                                                                                                                       |
| `float`         |                                    |                        | A number that need not be exact: `number` in your code. Never for amounts.                                                                                                |
| `number`        |                                    | `unique`               | Counts up by itself, 1, 2, 3, for each company: `number` in your code. Nobody can enter or change it. Only in a new collection.                                           |
| `boolean`       |                                    |                        | `true` or `false`.                                                                                                                                                        |
| `date`          |                                    | `unique`               | A day: `"2026-02-01"`.                                                                                                                                                    |
| `time`          |                                    | `unique`               | A time of day: `"08:00:00"`.                                                                                                                                              |
| `datetime`      |                                    | `unique`               | A moment, always in UTC: `"2026-02-01T08:00:00.000Z"`.                                                                                                                    |
| `zonedDatetime` |                                    |                        | A time at a place, for what is planned: `{ local: "2026-02-01T08:00:00", zone: "Europe/Berlin" }`.                                                                        |
| `period`        |                                    |                        | From one moment to another: `{ start, end }`. `end` can be `null`.                                                                                                        |
| `money`         |                                    |                        | An amount: `{ amount: "120.0000", currency: "EUR" }`, exact, with 4 digits behind the point.                                                                              |
| `enum`          | `options`                          | `unique`               | One of a few texts, which stand in `options`.                                                                                                                             |
| `relation`      | `target`                           | `unique`, `onDelete`   | The ID of another record. `target` is its collection, and `onDelete` says what happens when it is deleted: `restrict`, `unlink` or `cascade`.                             |
| `state`         | `initial`, `states`, `transitions` |                        | A status that changes only in the steps in `transitions`.                                                                                                                 |

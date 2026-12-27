# RFC 21: Conditions

Status: accepted

Stories: S-017.3 (never mix currencies), S-050.1 (what fits), S-025.4 (without attributes), S-025.1 (a condition that cannot be checked)

Decisions used: DAT-05, DAT-11, DAT-21, AUT-06, AUT-08, CON-16

Decisions added or changed: none

## Summary

A condition says which records fit, such as "open, and not in team Blue". Access rules and questions use the same ones, in memory and in SQL. There are two kinds, because a gap in the data means something else in each: `filter` for what somebody looks for, and `access` for what somebody may do.

`readCondition` checks a condition against the model. `plainOf` brings it into a simple form without "not". `holds` runs that in memory, and `whereOf` turns it into SQL. RFC 22 builds the access rules on this. The RFC on finding records builds the questions.

## Example

```json
{ "not": { "field": "team", "op": "eq", "value": "0197f0c2-0000-7000-8000-00000000000b" } }
```

The value is the ID of team Blue. A ticket without a team:

| Kind     | Fits? | Why                                            | SQL                                         |
| -------- | ----- | ---------------------------------------------- | ------------------------------------------- |
| `filter` | Yes   | It is not in Blue                              | `(t.team_id IS NULL OR t.team_id <> $1)`    |
| `access` | No    | Nobody knows its team, and a gap opens nothing | `t.team_id <> $1`, which NULL does not pass |

The words `some`, `every` and `none` ask about related records:

```json
{ "relation": "task.ticket", "some": { "field": "status", "op": "in", "value": ["open", "waiting"] } }
```

## Rules

### How a condition is written

1. A condition is one of these objects of JSON, and has no other key:

   | Form                                          | It fits when                                                                     |
   | --------------------------------------------- | -------------------------------------------------------------------------------- |
   | `{ "and": [...] }`                            | Each of them fits. An empty list always does                                     |
   | `{ "or": [...] }`                             | One of them fits. An empty list never does                                       |
   | `{ "not": ... }`                              | Rules 13 and 14                                                                  |
   | `{ "field": ..., "op": ..., "value": ... }`   | The comparison of rule 4 does                                                    |
   | `{ "relation": ..., "some": ... }`            | One related record fits                                                          |
   | `{ "relation": ..., "every": ... }`, `"none"` | Each related record fits, or none does. Only where there can be several (rule 3) |

2. A field is written by its name, or is `id`, `version`, `createdAt`, `createdBy`, `updatedAt` or `updatedBy`. One that a plugin added has the plugin's key and an underscore in front: `csat_skip` (RFC 49 rule 8).
3. A relation is a relation field of the collection, such as `customer`: at most one related record, and only `some`. From the other side it has the plural of the collection that points here: `tasks` stands for all tasks that point to this ticket. A schema file can give another name with `inverse` ([RFC 13](./0013-schema-files-and-the-model.md) rule 91). A relation of a plugin to a collection that is not its own, and one to a member, has the whole name of its collection, a dot and its field: `csat.survey.ticket`. A field with several links takes `some`, `every` and `none` too, and [RFC 67](./0067-fields-with-several-links.md) rules 48 to 61 say what they mean.
4. These comparisons exist:

   | `op`                              | For                                                                                                                                                       |
   | --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
   | `isEmpty`, without `value`        | Every field                                                                                                                                               |
   | `eq`                              | Every type but `text`, `float`, `money`, `period` and `zonedDatetime`                                                                                     |
   | `in`, with a list                 | The same, but not `boolean`                                                                                                                               |
   | `lt`, `lte`, `gt`, `gte`          | `string`, `integer`, `number`, `bigint`, `decimal`, `float`, `date`, `time`, `datetime`, `money` by rules 32 to 38, and `zonedDatetime` by rules 39 to 44 |
   | `ieq`, `icontains`, `istartsWith` | `string`, only in the kind `filter`: without regard to case and accents (RFC 28)                                                                          |
   | `contains`, `startsWith`          | `string`, `text`                                                                                                                                          |

   `id`, `createdBy`, `updatedBy` and a relation are compared with an ID, and only by `isEmpty`, `eq` and `in`. `version` counts as `integer`, `createdAt` and `updatedAt` as `datetime`.
5. A value has the form of RFC 14 rule 45. It is never `null`. A question can also have a time such as "now", which is worked out before (RFC 27 rule 3). For `contains` and `startsWith`, an empty text is a fault: it would fit every record that has a value. A text is brought into the form NFC, and one with the character U+0000 is refused, because PostgreSQL takes none.
6. The value for a `state` is the name of a state, and for an `enum` an option.
7. In the kind `access`, `{ "param": "<name>" }` can stand for a value. Who reads the condition says which names there are, and the type of each. Its type has to be that of the field. A list of values is only for `in`. A `param` never stands for the value of a `state` or an `enum`.
8. A condition has at most 100 comparisons, 200 objects of rule 1 in all, 8 levels, and 10 relations, at most 2 of them one inside the other. A list has at most 500 values for `access` and 1,000 for `filter`, and all lists together 10,000. Each object of rule 1 is a level, and `isEmpty` is a comparison.
9. `readCondition` gives the condition with owners and IDs in place of names, also for states. So it can be stored, and a new name changes nothing. With `readStored` such a one is read again and checked in the same way.
10. Otherwise it gives faults: the place, such as `and[1].value`, and what is expected there. A fault never holds the value. There are at most 20, and `more` says whether there would be others. It is also true if a part was not looked at. A fault about a limit of rule 8 also has `limit`, with the highest number allowed and the one found, so that a question can answer `data.query_too_large` (S-050.5). Levels are counted only up to the first one too many. The names that exist stand only in a fault about the collection of the question, never about a related one. Of the relations from the other side, only the form is told: `"<collection>.<field>"` for records that point here. Their names are names of other collections. A condition that is too large by rule 8 is not looked into any further, so its other faults come once it is smaller.
11. The caller chooses the error: `access.invalid_rule` or `input.invalid`.

### What fits

12. Every comparison with an empty field fails, except `isEmpty`. An empty text is not empty in this sense.
13. In a condition of the kind `access`, a comparison with an empty field, or with a `param` that has no value, is **unknown**, and so is `some`, `every` or `none` when there is no related record. For `contains` and `startsWith`, a `param` with an empty text has no value: otherwise a member whose attribute is empty would see everything. `isEmpty` is always true or false.
14. "Unknown" is neither: `not` leaves it unknown, `and` is false if one part is false, `or` is true if one part is true, and otherwise unknown wins. `every` counts like `and`, `some` like `or`, and `none` is the opposite of `some`. Only what is true fits.
15. So `not (team is Blue and priority is high)` fits a ticket without a team whose priority is low, also for `access`: it is certain without the team.
16. The caller says for each collection which of its records count, with `shown`: for `filter` those that the person may see, for `access` those that are not deleted. A related record that does not count is not there for `task.ticket`. For `customer`, everything that `some` asks about it is unknown.
17. For `filter`, that also holds for each comparison of the field `customer` itself, also `isEmpty`: the ticket shows such a customer as unavailable. For `access`, the link itself is compared, whatever became of the customer.
18. Texts are compared by their exact characters, and ordered by the numbers of their characters in Unicode. In `contains` and `startsWith`, `%`, `_` and `\` are characters like any other.
19. A `bigint` and a `decimal` are compared with all their digits. Two forms of the same value are equal: `12.5` and `12.50`, or a `datetime` with and without `.000`. `holds` brings both sides into the form of RFC 16 rule 38 first.

### The plain form

20. `plainOf` gives a form that has only `and`, `or`, comparisons, and `some` or `none` of related records. There is no "not", and each comparison has an opposite of its own: `ne`, `notIn`, `notContains`, `notStartsWith`, `isPresent`, and `gte` for `lt` and so on. `isMissing` stands beside them, for a `param`.

    The values for the `param`s go through `paramsOf` once, and `holds` and `whereOf` take nothing else. A value without the form of rule 5 for its type counts as no value, and so does a list with one such entry, or with more entries than rule 8 allows. An empty list is a value. `paramsOf` names those that it refused, for the log. A `decimal` for a `param` has at most 38 digits in all, wherever the point stands, as rule 29 can send it. A `string` has at most 512 characters. The function is in `schema`, because the form of a value is checked there.
21. In it, an empty field passes no comparison but `isEmpty`, also none of the opposites. A `param` without a value passes none but `isMissing`. In SQL, both become `true` or `false`. So "unknown" in SQL and "false" in memory lead to the same, everywhere, and both databases get the same operators.
22. `not` goes inward until it stands before a comparison, and turns `and` into `or`. Then the opposite of the comparison takes its place. For `filter`, "or is empty" is added.
23. "Each related record fits" becomes "none of which it is not certain that it fits". For `access`, "and there is one" is added.
    "Not certain" also means that a `param` has no value: `isMissing` says that. Without it, "no task belongs to my team" would show every ticket when nobody knows my team.
24. `shown` stands inside `some` and `none`, beside the condition. It is never turned around. `plainOf` throws a `TypeError` when it is not given: a forgotten one would tell of hidden records. Where all count, it gives an empty `and`.
25. `needsOf` names the fields and relations that a plain form uses.

### In memory and in SQL

26. `holds` answers for one record. It asks `has` for each `some` and `none`, with the condition inside. `shown` stands in there already (rule 24), so whoever answers looks at all of them. If a value or relation that `needsOf` names was not given, it throws a `TypeError`: a guess could open something.
27. `whereOf` gives the part for `where` of a statement of RFC 16. Each related table is tied to the `workspace_id` of the nearest table around it that has one (RFC 16 rule 53), so no ID of a workspace is passed and none can be wrong. The caller ties the first one. A related table is named `sys_r1`, `sys_r2` and so on. If the caller's own name has this form, it is a `TypeError`. A table of a `global` collection has no `workspace_id` and is not tied. If a related table has one and no table around it does, it is a `TypeError`: nothing would say which workspace counts. Each value is sent apart from the text.
28. Related records are asked for with `exists` and `not exists`, and never with a join. So no record comes twice. Each related table gets a name of its own, which differs from every other one in the statement, also when a condition leads back to the same collection.
29. On MariaDB, a `bigint` is sent as `cast(? as signed)`, and a `decimal` as `cast(? as decimal(38,s))`, where `s` is the number of its digits after the point. Otherwise MariaDB compares it with the column as a `double`, and `9007199254740993` equals `9007199254740992`. `stored` does that (RFC 16 rule 40), also for a value that is saved, and rule 56 of RFC 16 allows this one `cast`.
30. `contains` becomes `like`, and its opposite `not like`, with a `\` before each `%`, `_` and `\` of the value. That counts on the `sql_mode` of RFC 16 rule 42. `startsWith` becomes a range: from the value on, and before the first text behind all that begin with it. For `b` that is `t.name >= 'b' and t.name < 'c'`, and the opposite is `t.name < 'b' or t.name >= 'c'`. The last character of the value gives way to the next one of Unicode, and U+D7FF to U+E000. U+10FFFF has none, so it is left out and the one before it counts, or only the first part is asked. With an index, MariaDB looks for `like 'b%'` only up to U+FFFF, and would leave out `b` with an emoji behind it.
31. An empty list sends no `in ()`, which is no SQL: it never fits, and its opposite is `is not null`. An empty `and` becomes `true`, an empty `or` `false` (RFC 16 rule 66).

### Amounts of money

32. The value for a `money` has an amount and a currency, in the form of RFC 14 rule 45: `{ "field": "fee", "op": "lte", "value": { "amount": "100", "currency": "EUR" } }`. An amount alone is a fault, so nobody compares without naming a currency.
33. A `money` has no `eq` and no `in`. "Exactly 10 EUR" is `gte` and `lte` together.
34. Only amounts in the same currency are compared. For another currency the comparison is unknown, for both kinds, and rule 14 goes on from there. So 100 KWD fits neither "at most 100 EUR" nor "not above 100 EUR". For `access`, a grant does not allow it and a restriction refuses it. In a `filter`, only fees in EUR count.
35. An empty amount is as every empty field: unknown for `access`, and "does not fit" for a `filter` (rules 12 and 13). So "not above 100 EUR" as a `filter` also finds a record without a fee.
36. `fee.currency` stands for the currency of `fee`. It has `eq` and `in`, with three letters A to Z, and the value is never a `param`. A difference is certain here: 7 USD fits "not in EUR". If a plugin with the key `fee` has added a field `currency` to the collection, the name is a fault that names both. In SQL and in the plain form it has the form of a text.
37. In the plain form, each comparison of an amount needs the currency of its value. Its opposite does too, so `lte` becomes `gt` in the same currency. Where rule 23 needs "not certain", `isOther` is added, with the same value or `param`: there is an amount, and its currency is another one. A `param` without a value passes it as little as any other. Without it, "every fee is at most 100 EUR" would fit a ticket with a fee of 5 USD.
38. In SQL, a comparison of an amount becomes `(t.fee_currency = $1 and t.fee_amount <= $2)`, with the `cast` of rule 29 for the amount. `isOther` becomes `t.fee_currency <> $1`. `needsOf` names the field `fee` for both of its parts, and `holds` takes the currency from its value. So whoever may not read `fee` cannot ask for its currency either.

### Times with a zone

39. A `zonedDatetime` is compared by its moment, as a list is sorted by it (RFC 27 rule 8). That is the one that was saved with the field, in its column `_utc` (RFC 13 rule 60).
40. The value is a moment in the form of a `datetime`, a time of RFC 27 rule 3 as for a `datetime`, or `{ "local": "2027-03-01T08:00:00", "zone": "Europe/Berlin" }`. The last one becomes its moment in the same way as when it is saved. For a time that the clocks have twice, that is the first, and for one that they skip, the one later by the gap.
41. It has no `eq` and no `in`. 8 in Berlin and 7 in London are one moment and two appointments, and nobody could know which is meant. "Exactly then" is `gte` and `lte` together. In code, a plain value beside such a field does not compile.
42. Only the kind `filter` has `lt`, `lte`, `gt` and `gte` for it. In the kind `access` they are a fault, in a grant, a restriction, the condition of an attribute and a rule of a plugin alike, and `isEmpty` stays the only one: a rule for access is also worked out in memory, from the time and the zone. If the rules of a zone have changed since the field was saved, memory and database would answer differently about the same right.
43. When the rules of a zone change, the time and the zone stay, and so does what a person sees. The saved moment stays too, until a save changes the time or the zone. Writing the same value again changes nothing, as for every field (RFC 24 rule 16). Until then the record can be missing at the edge of a list, or stand in the wrong place. Working these moments out anew is left out here.
44. In SQL, each comparison and `isEmpty` name the one column `_utc`, so an index on the field serves them (RFC 17 rule 12).

## Tables and types

No tables. In `conditions`:

```ts
export type Kind = "filter" | "access";
export type Param = { readonly param: string };
export type Amount = { readonly amount: string; readonly currency: string }; // rule 32
export type Item = string | number | boolean | Amount;
export type Operator =
  | "isEmpty"
  | "eq"
  | "in"
  | "lt"
  | "lte"
  | "gt"
  | "gte"
  | "contains"
  | "startsWith"
  | "ieq"
  | "icontains"
  | "istartsWith";
export type Part = Ref | { readonly system: SystemField } | { readonly currencyOf: Ref }; // rule 36
export type Way = { readonly to: Ref } | { readonly from: FieldRef }; // `customer`, or `task.ticket`

// With owners and IDs. This is what is stored.
export type Condition =
  | { readonly and: readonly Condition[] }
  | { readonly or: readonly Condition[] }
  | { readonly not: Condition }
  | { readonly field: Part; readonly op: Operator; readonly value?: Item | readonly Item[] | Param }
  | { readonly relation: Way; readonly some: Condition }
  | { readonly relation: Way; readonly every: Condition }
  | { readonly relation: Way; readonly none: Condition };

export type Plain =
  | { readonly and: readonly Plain[] }
  | { readonly or: readonly Plain[] }
  | {
      readonly field: Part;
      readonly op: Operator | Opposite;
      readonly form: Form;
      readonly value?: Item | readonly Item[] | Param;
      readonly whenEmpty?: boolean; // rule 13: what `contains` and `startsWith` give for a param with an empty text, also turned around
    }
  | { readonly isMissing: string } // the name of a param
  | { readonly relation: Way; readonly collection: Ref; readonly some: Plain }
  | { readonly relation: Way; readonly collection: Ref; readonly none: Plain };
export type Opposite = "isOther" | "isPresent" | "ne" | "notIn" | "notContains" | "notStartsWith";

declare const checkedParams: unique symbol;
export type Params = { readonly [checkedParams]: Readonly<Record<string, Item | readonly Item[] | undefined>> };
// in `schema`: rule 20
export function paramsOf(
  known: ConditionOptions["params"],
  kind: Kind,
  values: Readonly<Record<string, unknown>>,
): { readonly params: Params; readonly refused: readonly string[] };
export interface Loaded {
  value(field: Part): Item | null; // throws when it was not loaded
  has(relation: Way, condition: Plain): boolean; // whether one of all related records fits, hidden and deleted ones included; the same
}
export function plainOf(checked: Checked, shown: (collection: Ref) => Plain): Plain;
export function needsOf(plain: Plain): { readonly fields: readonly Part[]; readonly relations: readonly Way[] };
export function holds(plain: Plain, record: Loaded, params?: Params): boolean;
```

`Checked` is a condition with its kind, and the form and collection of each part. Only `readCondition` and `readStored` make one. In `schema`:

```ts
export interface ConditionOptions {
  readonly kind: Kind;
  readonly params?: Readonly<Record<string, { readonly type: Field["type"] | "id"; readonly list: boolean }>>;
}
export type ConditionRead =
  | { readonly ok: true; readonly condition: Condition; readonly checked: Checked }
  | { readonly ok: false; readonly faults: readonly ConditionFault[]; readonly more: boolean };
export interface ConditionFault extends Fault {
  readonly limit?: { readonly most: number; readonly found: number }; // rule 10
}
export function readCondition(model: Model, collection: Ref, input: unknown, options: ConditionOptions): ConditionRead;
export function readStored(model: Model, collection: Ref, input: unknown, options: ConditionOptions): ConditionRead;
```

In `database`: `whereOf(at: { tables: readonly Table[]; collection: Ref; name: string }, plain: Plain, params?: Params): Expression<SqlBool>`. `tables` is what `tablesOf` gives, `collection` is that of the statement, and `name` is the name that its table has there.

A checked comparison of an amount has `isAmount: true`. Its form is that of a decimal, and a `param` does not show that its value has a currency. Without the mark, rule 37 could not add `isOther`.

`Ref`, `FieldRef`, `SystemField`, `Field` and `Model` are those of RFC 13, and the first three move to `contracts`, since `conditions` imports nothing else. `Form` is a key of `Forms` of RFC 16, and moves there too. `Fault` is that of RFC 14, with a place in `field`.

```
packages/core/conditions/src/   index.ts  condition.ts  plain.ts  holds.ts  compare.ts
packages/core/schema/src/conditions/   read-condition.ts  operators.ts
packages/core/database/src/conditions/   where-of.ts
```

## Errors

No codes of its own (rule 11). What a fault says is expected:

| When                                                       | Expected                                |
| ---------------------------------------------------------- | --------------------------------------- |
| A key that is unknown, missing or too much                 | The forms of rule 1                     |
| No such field, relation or state                           | The names that there are, at most 20    |
| `customer.number` as a `field`, with a relation `customer` | `{ "relation": "customer", "some": … }` |
| A comparison that the type does not have                   | Those that it has                       |
| A value of the wrong form, or `null`                       | The form. For `null`, `isEmpty`         |
| An amount without a currency                               | `{ amount, currency }`                  |
| `fee.currency` with two meanings (rule 36)                 | Another name for the field or plugin    |
| `every` or `none` for a relation to one record             | `some`                                  |
| A comparison but `isEmpty` for a field with several links  | `some` with the field `id`              |
| Too many comparisons, levels, values, relations            | The limit                               |

## Security and tenancy

- **A gap opens nothing** (AUT-06), also under `not` and behind a relation (rules 13 and 14).
- **A hidden record tells nothing:** neither a condition on it nor its opposite finds the record that points to it (rules 16 and 17). Whether somebody may use a field at all is not asked here. RFC 22 does that before.
- **An upper limit is only that:** "at most 100 EUR" also fits -500 EUR. Whoever wants no negative amount adds a second comparison.
- **Workspaces:** each table of a condition is tied to the one of the statement, and a statement in which one is not is refused (RFC 16 rule 52).
- **Text from outside** never becomes SQL: names come from the model, and values are sent apart.
- **Cost:** the limits of rule 8 hold before anything runs. The names in a fault come from the model, so they tell somebody without rights which fields there are. Whoever answers strangers checks the right to the collection first. For a related collection the fault gives no names (rule 10).
- **A stored condition** is checked again each time it is read (rule 9). One that names a removed field gives a fault, and RFC 22 says what a rule does then.

## What we did not choose, and why

| Alternative                                                        | Why not                                                                                                          |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `NOT (...)` in SQL, with `IS DISTINCT FROM` and `<=>`              | Two dialects, and each new comparison has to think of "unknown" again. For `access` it needs a second way anyway |
| Adding "is present" to each comparison, and leaving `not` in place | `not (team is present and team is Blue)` fits a ticket without a team: the leak that it should stop              |
| One language for access, another for questions                     | The same words would have two sets of faults, limits and tests (DAT-11). Here only rules 8, 13 and 17 differ     |
| Another currency counts as "does not fit", and not as unknown      | Under `not`, 100 KWD would fit "not above 100 EUR", and somebody could pay it back                               |
| A finished library for conditions in JSON                          | None knows owners and IDs, "unknown" and both databases. Its text of SQL would pass by RFC 16 rule 36            |

## How to test it

The test that decides is generated: random conditions of both kinds over random records with many gaps and hidden ones, and with values for a `param` that are missing, wrong or an empty list. The same value comes in two forms, and some conditions lead back to the collection where they began. Each is answered in four ways: by rules 12 to 19 read directly, with "unknown" as a third value; by `holds`; by PostgreSQL; and by MariaDB. All four have to give the same records. `check` runs a few hundred in memory, and the tests in containers a few thousand.

| Rules    | Test                                                                                                                                                                                                                                                                                                                              |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 to 8   | One table: each form, each `op` with each type, one above and at each limit, `null`, a wrong key, U+0000, an empty text for `contains`. A condition at every limit at once runs on both databases                                                                                                                                 |
| 9 to 11  | A state, a field and a collection renamed after storing. A stored one that names a removed field. 21 faults. No fault holds a value                                                                                                                                                                                               |
| 12 to 19 | The generated test. By hand: an empty text as a `param` for `startsWith`, alone and under `not`; rule 15, `a` and `a` with a space, an emoji beside U+FF5E, `100%`, `a_b`, `\`, two numbers that differ in the last of 30 digits                                                                                                  |
| 20 to 25 | The plain form of ten conditions, written by hand. `shown` left out                                                                                                                                                                                                                                                               |
| 26       | A field and a relation that were not loaded                                                                                                                                                                                                                                                                                       |
| 27 to 31 | A related table behind a global one, and one with nothing to tie it. A task of another workspace that points to a ticket of this one, written past the framework, is never found. An empty list. Rule 29 without the `cast` fails the generated test                                                                              |
| 32 to 38 | The generated test, with amounts. By hand: 100 KWD with "at most" and "not above 100 EUR", as a grant, a restriction and a filter. An amount without a currency. "Every fee is at most 100 EUR" with one in USD. A plugin with the key `fee`                                                                                      |
| 39 to 44 | 9 in Berlin and 8 in New York: Berlin comes first by the moment. Both after a moment and exactly at it. `eq`, and a rule for access. The plan of the database for the list names the index. The generated test has these comparisons for `filter`, with empty fields and `not`: in memory it works out the moment as rule 40 does |

**Tried so far:** 9,000 generated conditions with hidden and deleted records, and 6,000 without, on 120 tickets, PostgreSQL 16 and MariaDB 11.8: no difference. With numbers sent as text and no `cast`, 12 of 2,000 were wrong on MariaDB. Two rules broken on purpose were noticed. Another 6,000, of which the 3,000 for access could have missing values for a `param`, in memory and on both databases: no difference. Without `isMissing`, 21 of 1,200 were wrong, in all three alike. The SQL was written directly, without Kysely and without workspaces. How fast it is on many records was not measured.

**Tried for amounts:** another 18,000 generated conditions, of which 8,841 use an amount, in EUR, USD and KWD, with gaps, hidden records and missing values for a `param`: no difference between the direct reading, memory, PostgreSQL 16 and MariaDB 11.8. Without `isOther`, 94 of 2,000 were wrong in all three alike.

## Left out

- Comparing a `period` by more than `isEmpty`, and converting between currencies.
- Working out the saved moments of a `zonedDatetime` anew when the rules of a zone have changed (rule 43).
- Asking for the number of related records, and for the category of a state.
- Files (S-058). Until a design brings them, a condition that names such a field gives a fault, also with `isEmpty`.
- Comparisons that a plugin adds.

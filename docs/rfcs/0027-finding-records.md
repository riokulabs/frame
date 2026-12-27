# RFC 27: Finding records

Status: accepted

Stories: S-050.1 to S-050.5. Case and accents are in RFC 28

Decisions used: DAT-08, DAT-09, DAT-11, DAT-16, DAT-20, DAT-21, DAT-38, DAT-39, AUT-02

Decisions added or changed: none. It changes RFC 5, 13, 16, 20, 21, 23, 24 and 26, as listed under "Changes to other RFCs"

## Summary

A question is one piece of JSON: which records, in which order, how many, and what comes along. `data` turns it into a few statements that already hold the access rules. So nothing is read and then thrown away, and no count tells of a hidden record.

A list goes on by a mark, not by a page number. The mark is encrypted, because it holds a value of the last record.

Comparing and sorting without case and accents needs a second form of each text in the database. That is RFC 28, and a list sorted by a `string` goes by that form.

## Example

Tom looks for the open tickets that have waited longest:

```json
{
  "from": "ticket",
  "where": {
    "and": [
      { "field": "status", "op": "eq", "value": "open" },
      { "field": "dueAt", "op": "lt", "value": { "startOf": "day", "add": 1 } }
    ]
  },
  "select": ["subject", "dueAt", "team"],
  "include": { "customer": { "select": ["name"] } },
  "sort": ["dueAt"],
  "limit": 25
}
```

The answer:

```json
{
  "records": [
    {
      "id": "0197…",
      "version": 4,
      "subject": "Printer",
      "dueAt": null,
      "team": null,
      "customer": { "unavailable": true }
    },
    {
      "id": "0198…",
      "version": 2,
      "subject": "Login",
      "dueAt": "2026-12-20T09:00:00.000Z",
      "team": "0191…",
      "customer": { "id": "0192…", "version": 2, "name": "Müller" }
    }
  ],
  "more": true,
  "next": "9f2c81d4.k3Jx…"
}
```

The first ticket has a customer that Tom may not see. If Tom may read `dueAt` on his own tickets only, the question fails with `access.field_not_readable`: sorting by it would tell the order of the others.

A related record is reached in three ways, one for each part of the question:

| Part      | Form                                                                                  |
| --------- | ------------------------------------------------------------------------------------- |
| `where`   | `{ "relation": "customer", "some": { "field": "number", "op": "gt", "value": 100 } }` |
| `sort`    | `"customer.number"`                                                                   |
| `include` | `{ "customer": { "select": ["name"] } }`                                              |

## Rules

### The question

1. A question has `from`, and can have `where`, `select`, `include`, `sort`, `limit`, `after`, `offset`, `count` and `strong`. Another key, or a value of another kind, gives `input.invalid`. So does each fault of RFC 21 rule 10. All faults of a question come at once, 20 at most. Two things are not looked into, and then `more` is true: a `where` that is too large (RFC 21 rule 10), and everything that needs the collection if `from` is absent or no text.
2. `where` is a condition of the kind `filter` (RFC 21).
3. In it, a value can be a time instead of a text. For a `datetime` and a `zonedDatetime` it is `{ "now": true }`, or `{ "startOf": "day" | "week" | "month" | "year", "add": n, "zone": "…" }`. For a `date` it is `{ "today": n, "zone": "…" }`. `n` is a whole number from -10,000 to 10,000, and 0 if absent. A moment before the year 1000 or after 9999 gives `input.invalid`. A week begins on Monday.
4. Without `zone`, it is the zone of the workspace. `now` is one moment for the whole question. `data` works these values out before anything else, so no statement asks the clock of the database. For the next page they are worked out afresh.
5. `select` names fields. Without it, all come that the person may read. `id` and `version` always come. `fee.currency` is no field but a name for conditions, groups and totals: `fee` has both parts.
6. `include` names relations of RFC 21 rule 3 and gives for each a question with only `where`, `select`, `include`, `sort` and `limit`. For one that leads to at most one record, only `select` and `include` are allowed. It goes 3 levels deep at most.
7. `sort` names at most 3 fields, more give `data.query_too_large`, with `-` in front for the opposite direction. A field of a related record is written `customer.number`, over one relation of the collection itself. The same field twice, in either direction, gives `input.invalid`.
8. `text`, `money`, `period`, `fee.currency`, a relation itself, `createdBy`, `updatedBy` and a field from the other side cannot be sorted by: `input.invalid`. A `zonedDatetime` goes by its moment.
9. `limit` is 1 to 200, and 25 if absent. `after` and `offset` exclude each other.
10. A page number is given as `offset`, and `offset` and `limit` together are at most 10,000.

### Who may ask what

11. If `never` of RFC 22 is true for one bearer, the answer is `access.denied`, before anything is read and before any fault of the question is told. A `from` that names no collection gives the same, with the same text: there is no such collection, or you may not read it. So nobody can try out names.

    For a related collection of this kind, the records behind a relation of the collection itself, such as `customer`, count as unavailable. A relation from the other side, such as `message.ticket`, is answered in `where`, `include`, `sort`, `groupBy` and `totals` like a name that does not exist, in the same list of faults. Whoever reads the question is told for that which collections these are.
12. The rule for reading of each bearer stands in the `where` of the statement, next to the condition of the question. `shown` of RFC 21 is that rule for each related collection.
13. A field in `where`, `sort`, a group or a total, also one of a related collection and each relation on the way to it, has to be readable on every record that each bearer may read (`everywhere`). Otherwise it is `access.field_not_readable`, which names the field, also if it is readable on no record (S-025.2). The name of a field is no secret, only what is in it. So `team.name` needs `team` and `name`, and `messages` from a ticket needs the field `ticket` of a message.
14. A field in `select` need not be. The statement also asks, for each grant whose condition decides about fields, whether it fits this record. A field that is not covered is left out of the record, and its name stands in `restricted`. Without `select`, that holds for every field of the collection.
15. A relation shows the ID of its target only if each bearer may read the target. Otherwise it is `{ "unavailable": true }`, the same for a hidden one and one that is gone.

    `include` needs the right to the relation field itself as well. For a field of the collection, rule 14 holds for each record: without the right, its name stands in `restricted`, and its target is not read. For a relation from the other side, such as `message.ticket`, rule 13 holds for `ticket` in `message`.

### Order and pages

16. After the fields of `sort` comes the ID, in the direction of the last one. Without `sort`, it is the ID alone, the oldest first.
17. An empty value is lowest. A related record that is hidden or not there counts as empty. A `string` goes by its folded form (RFC 28 rule 21). Until that is built, sorting by one is `input.invalid`.
18. An `enum` and a `state` go by the order in the schema. One that the model does not have comes after all others, and is given as it stands: a newer release may have it (S-027.2).
19. `more` says whether another record follows. For that, one more than `limit` is read.
20. `next` is the mark for the page after this one. It stands there only if `more` is true.
21. After a mark, the statement has the form that Q-DAT-10 found fast on both databases: `dueAt >= x and (dueAt > x or (dueAt = x and id > y))`. With more fields, the inner part has the same form for the next one. Where a later field may be empty, its comparisons say what rule 17 means: after an empty value, going up, come all that have one.
22. If the first field of `sort` may be empty, the page is read in at most two statements, one for the records with an empty value and one for the others. Going up, the empty ones come first, and going down last. The second is asked only if the first did not fill the page, and after a mark behind the first half, only the second. An `or` between the two would make both databases read the whole index.

    On PostgreSQL, each field in the order names the place of empty values by rule 17: `asc nulls first` or `desc nulls last`. That holds in every place, in both statements, and for a field of a related record, also a unique one such as `customer.number`. Two kinds name none, because the index would not be used otherwise (RFC 17 rule 16): `id`, `createdAt` and `updatedAt` of the collection itself, which are never empty, and its own unique field if it stands first and is no `string`. In the statement for those with a value, this unique field stands alone, without later fields and without the ID, because no two records have the same. A unique `string` is no exception, because it is sorted by its folded form, and `X1` and `x1` have the same one (RFC 28 rule 21). In every other order, the ID stands last. So two tickets of one customer both come, once each.
23. A mark holds the values of the last record for the fields of `sort`, and its ID. It is encrypted with AES-256-GCM, with 12 random bytes for each. Bound to it, as further data, are the workspace, the asker (RFC 23 rule 36), the question as it was sent, without `after`, `offset`, `limit` and `count`, and the number of the order's rules.
24. If a mark cannot be decrypted with exactly that, the answer is `data.page_mark_invalid`. So a changed mark, one of another person, and one of another question need no further check. The number of rule 23 rises when the order of RFC 21 rule 18, that of the options of a sorted field, or the number of the folded forms (RFC 28 rule 3) changes: it is a hash of these. So is a mark with more than 65,536 characters, before anything decrypts it.
25. Each workspace has a key of its own for marks. It comes from `core.appKey`, a new secret of at least 32 bytes, through HKDF: first with the purpose `page-mark` in `runtime`, then with the ID of the workspace in `data`. HKDF is always used with SHA-256, an empty salt, the purpose or the ID in UTF-8 as `info`, and 32 bytes as the result. `core.appKey` goes in as the bytes of its text in UTF-8, also if the text looks like hexadecimal or base64. For the key `0123456789abcdef0123456789abcdef` and the purpose `page-mark`, the result begins with `dc75a010`. One key for all would, after some billions of marks, use the same 12 bytes twice. A mark for a page begins with the mark of the key that it was made with (S-078): the first 4 bytes, as 8 hexadecimal digits, that HKDF gives from `core.appKey` for the purpose `key-mark`, and a point. A server that has two keys, because one is being changed, reads both and writes with the newer one. Once the old one is gone, rule 24 holds. `core.appKey` never leaves `runtime`, and is not used for anything directly. An app with a collection needs it in production. The RFC on a safe start says what holds in development.

### Counts

26. Without `count` nothing is counted. With `"capped"`, at most 10,001 are counted, and the answer is `{ "count": 10000, "more": true }` for more than 10,000. With `"exact"`, all are.
27. The count has the condition and the rights of the list, but not the mark.

### Totals

28. A question for totals has `from`, `where`, `groupBy` and `totals`. `totals` gives names to `count`, `countDistinct`, `sum`, `avg`, `min` and `max` of a field, such as `{ "sum": "amount" }`. `countDistinct` is for the types that have `eq` in RFC 21 rule 4, and for `amount.currency`.
29. `sum` is for `integer`, `bigint`, `decimal` and `money`, and is a text with all its digits. `avg` also has `digits`, 0 to 10. `data` works it out from the sum and the count with whole numbers, and rounds half away from zero.
30. `min` and `max` are for numbers, `money`, `date`, `time` and `datetime`. For a `float`, only these two.
31. `sum`, `avg`, `min` and `max` of a `money` need one currency. It is a group, `amount.currency`, or the filter names it, with `amount.currency` and `eq` or with a comparison of the same amount (RFC 21 rules 32 to 36). That comparison has to stand under `and` alone, from the top, so that every record meets it. One under `or` or `not` is not enough. Without a currency, or with two different ones, it is `input.invalid`.
32. Empty values do not count. For a relation, `countDistinct` counts only targets that each bearer may read, with or without groups. So it is 0 for the group of rule 35, and tells nothing of how many are hidden. Over no value at all, `count` is 0 and the others are `null`.
33. `groupBy` has at most 3 parts. A part is a field, one of a related record as in rule 7, or `{ "field": "paidAt", "by": "day" | "week" | "month" | "year", "zone": "…" }`. `by` is for `date`, `datetime` and `zonedDatetime`. A `text`, `float`, `money` and `period` cannot be a group, and a `zonedDatetime` only with `by`.
34. Groups go by the exact value, and come in the order of rules 17 and 18. A `string` goes by its exact characters here, a relation by its ID, and hidden targets come last. What a group is made from is worked out in an inner query, and the outer one groups by its columns. PostgreSQL would otherwise take the same expression with other places for values as another one.
35. A group for a relation has the ID, is `null`, or is `{ "unavailable": true }`. All hidden targets are one group.
36. For times, `data` first asks for the smallest and the largest value. It works out the beginning of each span between them in the named zone, and sends these moments in one `case` that halves them each time, not as a list that is joined. More than 1,000 spans give `data.query_too_large`. The second statement counts only records whose time is empty or lies between these two values. One that was saved in between is left out, as if it came after the question, and is never counted for a wrong month.
37. More than 1,000 groups give the same, and no group is given. For that, 1,001 are read.

### Related records

38. Each included relation is one statement for the whole page, at each level. It holds the rights of the related collection.
39. For a relation from the other side, `limit` counts for each record of the page. A `row_number` over the relation cuts there, and one more is read for `more`. Such a list has no mark: whoever wants the rest asks for the related collection itself. In code, a relation without `limit` is a plain list with all of its records (rule 46), and with one it is `{ records, more }`.
40. The records that an answer can have are worked out before anything is read: the limit, plus that times the limit of each included relation, and so on. More than 10,000 give `data.query_too_large`. A relation to at most one record counts as 1 for each record that has it.

    **In code, a list without `limit`** has no number before it is read, so it is left out of this calculation and counted while it is read: at most as many rows are read as still fit, and one more. What was found counts, and not what a `limit` beside it would allow. Each record counts as often as it stands in the answer: one customer behind 5,000 tickets is 5,000 records. Only what whoever asks may read counts. Above 10,000 it is `data.query_too_large`, and no record is given. The error names the list that was being read when it became too much, in the order of `include`. It says "more than 10,000", never how many, and points to `each`, `sum` and `limit`.

### Limits and time

41. `contains` is allowed only beside another comparison that narrows the list by an index. That is `eq`, `in`, `startsWith` or one of `lt` to `gte` with a field that comes first in an index, `ieq` or `istartsWith` with a field that has an index by RFC 28 rule 8, or `eq` and `in` with an ID or a relation. It has to stand under `and` alone, from the top. Otherwise it is `data.query_too_large`, which says so. The access rules do not count for that. In the `where` of an included relation, `contains` needs nothing beside it: the relation narrows that list by its index. A question whose own records are the members (`from` is `core.member`) needs nothing beside it either (RFC 50 rule 16). A comparison with a field of a member in a question for other records is no exception: tickets by the name of their assignee have to be narrowed as tickets.
42. A question has 5 seconds in the database for all its statements, and 60 in a job. Each statement gets what is left as `statementMs`. After that, it is `data.query_too_slow`.
43. All statements of a question run in one `read` (RFC 16), or in the transaction of the action that asks. `strong` is that of RFC 16 rule 29.
44. If a statement would have more than 60,000 values, RFC 22 rule 39 says what happens.
45. If several errors apply, the order of S-050 holds. A report names the collection, the time and the number of comparisons, and no value.

### In code

46. `find` and `totals` are no actions. From outside, whoever takes the question, such as the RFC on REST, calls the `Finder` with the principals that `principalsOf` gives for the asker (RFC 23). `ctx.data.ticket.page(question)` gives the same, with the bearers of the code. `from` is left out. **`find` gives a list with every record that fits,** and nothing around it, up to 10,000 records in one answer. More of them are `data.query_too_large`. So are `findOne`, `get` and each relation in `include` without a `limit` complete. `find` takes no `limit`, `after`, `offset` or `count`: a `TypeError`, also if the value is `undefined`. `page` takes them, and needs a `limit`: without one it throws a `TypeError`. The same holds for `find` and `page` of an opened app (RFC 33). From outside, 25 stays. In code, `sort` and `where` are checked at each call, as from outside. A key that is there with `undefined`, at any depth, throws a `TypeError` that names its place. Otherwise `where: undefined` would find everything. In code, `where` can also have the short form of `findOne` (rule 47), such as `{ status: not("open"), "customer.name": "Kim" }`. It is translated into the long form before anything else reads the question, also before the mark of a page is made: as JSON, two comparisons look the same. What has `field` with `op`, or `and`, `or`, `not` or `relation` with an object or a list, is the long form.
47. `findOne(values)` gives the first record by ID that has all these values, or `undefined`. `values` is an object with a plain value for each field, such as `{ ticket: id }`. In place of a value, a comparison can stand there that a function such as `lt` made, and never a plain object ([RFC 61](./0061-count-and-sum.md)). `not` turns a value or a comparison around. A key can also be a path over one or two relations, such as `"customer.name"`, and at a relation from the other side `some` or `none` says what the records there have (RFC 71 rules 7 to 14). An object without a field, and one with `undefined` or `null` in it, throw a `TypeError`: `findOne({ resetCode: input.code })` without a code must not find somebody else's record. For any other condition, such as one with "or", there is `page` with `limit: 1`. A time that is worked out is said with `now`, `today` or `startOf`, with a length in words such as `today("-7 days")` (RFC 71 rules 15 and 16).

    **`findOne(values, { include })` and `get(id, { include })` also give what the record points to,** with the `include` of `find`, by rules 6, 15, 38 to 40 and 49, so also with one more statement for each relation. In code, `true` stands for all fields of what is there: `data.invoice.get(id, { include: { project: { include: { customer: true } } } })`. So it does in `find` and `each`, where the `where` of a relation has the short form too. From outside, `true` stays `input.invalid`. A hidden target is no error, but `{ "unavailable": true }`, as in a list. A relation that the code may not read throws `access.field_denied` when its name is read, and with `select` at once, as if it were named there.
48. In an action, `find` sees what this action has changed so far. What it found is not locked: to change it, the code gives the version, or reads it with `get` and `lock` (RFC 24 rule 14).
49. A hidden record is as good as none for code too. Code that has to be certain, such as "is there no earlier refund for this order?", says `{ certain: true }` as the second argument of `find`, `findOne` or `totals`. Then each bearer needs the right to read every record of each collection in the question and each field that it compares: a grant without a condition, and no restriction on reading. The collection to which a compared relation leads is one of these too. Otherwise the call fails with `access.denied`, whether something is hidden or not (S-050.1). A relation is then compared as in a condition for `access` (RFC 21 rule 17): the link itself counts, also if its target is in the trash. Only this comparison changes. Everything else stays a `filter`, in which an empty field differs from every value. So a refund is found whose order was deleted. A `where` that goes through a relation, such as `order.number`, throws a `TypeError` with `certain`. Two at the same moment can still both find none: only a `unique` field stops that.
50. `exists(values)` says whether there is a record that has all these values, as in rule 47. It is always `certain`. So the short way to ask "is there none?" is also the safe one: who may not see everything is refused, and never hears "no" about something that is only hidden.
    In code, a field that stands in `restricted` throws `access.field_denied` when it is read by name, as with `get` (RFC 24).

51. **In code, `page` gives `next` too, always when `more` is true, and `after` takes it.** It is a mark of rules 20 to 25, because a route hands it on to its caller and gets it back in the next request. A route takes it as a `text()`: a mark can be longer than the 512 characters of a `string()`. It is bound to the collection and the question, to the workspace and to whoever asks, and also to the role under which the code runs. So a mark from a route with `runsAs` opens nothing in one without it, and the other way round. Before it is encrypted, the text of every mark is filled with spaces up to the next multiple of 64 bytes. Otherwise the length of a mark would tell how long a value is that the role may read and the caller may not, such as a name by which the code sorts. A command that has no `core.appKey` makes a key for itself, so `next` is never missing without a word. A mark that is not good gives `data.page_mark_invalid`. The caller hears this code, also from an action: most likely it was the caller who sent the mark.
52. **`each(question)` gives every record that fits, one after another:**

    ```ts
    for await (const invoice of data.invoice.each({ where: { field: "status", op: "eq", value: "open" } })) {
      total = total.plus(invoice.total);
    }
    ```

    The question is that of `find`, without `limit`, `after`, `offset` and `count`: these throw a `TypeError`. It has no end at 10,000. The second argument is that of `find`, so `certain` works here too.
53. `each` reads 200 records at a time, each time as a question of its own, and goes on behind the last record. So between two of them, a route that only reads holds no connection, and the 5 seconds of one question count for each by itself. Leaving the loop early asks nothing more. The whole list never stands in memory. If 200 records and what they bring along are too many for one answer (rules 40 and 55), it asks for the same place again with a quarter of them (50, 13, 4, 1), and stays with that number. Only one record that is too large by itself is an error, and those before it were given. In an action, a try that was too large is no error of its code.
54. `each` is no picture of one moment. A record that somebody adds or changes meanwhile comes or does not come, by where it stands then. Without `sort` the order is that of the IDs, which never change, so no record comes twice. With `sort`, one whose value changes during the loop can come twice or not at all, also if the loop itself changes it. What it gives is not locked, as in rule 48. **A loop that adds records which fit its own question does not end by itself,** because they come after the last one: a condition such as `createdAt` before `now` ends it, and otherwise the time that the action, the request or the job has.
55. **An answer has at most 16,000,000 bytes in its fields of the type `text`,** over all its lists. This holds from outside and in code, for a page as for a complete list, and for `get` and `findOne` with all that they bring along. Each text counts as often as it stands in the answer, and with the bytes that it has in JSON as UTF-8: a line break or a quote has two, and another control character six. One that whoever asks may not read does not count. Above that it is `data.query_too_large` as in rule 40. The error says that it is this limit, names the list that was too much, and points to `select`, to a smaller `limit`, and in code to `each`.
56. **The texts of the first record of the outer list do not count for rule 55.** So each record can be read by itself, whatever stands in it, and no such text ends the loop of rule 53. What the record brings along counts.
57. A page that is too large is an error, and never a shorter page. Whoever goes on with `offset` would miss records and not hear of it.
58. **The database sends no long text before it is known that it fits.** All texts that a statement gives have at most 1,000,000 bytes together: it gives a text only if it has at most as many bytes as each one can have for that, by the rows that this statement can give and its fields of the type `text`. In place of a longer one, it gives its size, which is `octet_length` on both databases: the bytes as UTF-8, and never more than those of rule 55. If these sizes fit into what is left of rule 55, the longer ones are read by the IDs of their records, with the same rights, in the same transaction. If not, that statement is never sent. So a page with short texts stays one statement.
    - **The bytes of rule 55 are counted by `data`,** from the texts that it has got, so both databases give the same number. That can still refuse the answer.
    - **A complete list** is asked for its first 201 records in this way. If there are more, it is asked once more for all, with the rows that it can still have.
59. In a transaction that writes, somebody can change something between the two statements. If a record has another `version` in the second one, or is missing there, for whatever reason, the action begins again, as after a conflict (RFC 16 rule 16).
60. **A text that whoever asks may not read does not leave the database,** also if that depends on the record. Neither its text nor its size is in what the statement gives.
61. **Long texts take at most half of the memory of a server.** That is the limit of Node.js for its heap. A text counts there with six times its bytes: in memory, a letter can take two, and it stands there once by itself, once in the answer and once in what goes to the connection. Together count:
    - each request, and each try of a job, with the question that had the most bytes of texts, also those of rule 56. It counts from when the sizes are known, and by the bytes of rule 55 as soon as the texts are there, until the answer is made or the try has ended, and so also while the code does something else. If the caller has left, the code can still have the texts, so they count until it has ended, and at most until the time is over that a request has for its answer. `each` counts with the page at which it is;
    - each answer over HTTP that is made as a whole, with its own bytes, and these only once, from then until nothing more of it is sent.
62. A question that would go above rule 61 gets `system.busy`. It does not wait: it would hold its connection meanwhile. It is looked at when its sizes are known, before the second statement of rule 58, and once more when its texts are counted. **With at most 100,000 bytes of texts it always goes on,** so ordinary lists work also when there is no room.
63. One line of [RFC 64](./0064-fair-turns.md) holds at most half of what rule 61 allows. Above that, its questions get `system.busy` in the same way. This holds also while no other company asks: somebody who reads slowly can hold an answer for half an hour, and another company would come in vain. An answer is never refused, so a line can hold more than its half with large answers that it reads slowly. For the other lines it counts with its half then. What is above that does not take their room: an answer on its way stands outside of the heap. In an app with one company, its line may hold all, and counts with all that it holds.
64. **If no other request and no answer holds more than 100,000 bytes, a question goes on, whatever rules 62 and 63 say.** So each record can be read on a small server too.
65. **`each` waits where a question gets `system.busy`,** and does not break off a loop that has done half of its work. It asks for the same place again once a second, for 10 seconds at most, and then the loop throws `system.busy`. The page before does not count any more from the moment that the next one is asked for. In an action it does not wait, because the action holds a connection: the action is undone and its caller gets `system.busy`.

## Tables and types

No tables. In `contracts`:

```ts
export interface Question {
  readonly from: string;
  readonly where?: unknown; // read by RFC 21
  readonly select?: readonly string[];
  readonly include?: Readonly<Record<string, Omit<Question, "from" | "after" | "offset" | "count" | "strong">>>;
  readonly sort?: readonly string[];
  readonly limit?: number;
  readonly after?: string;
  readonly offset?: number;
  readonly count?: "capped" | "exact";
  readonly strong?: boolean;
}
export interface Page {
  readonly records: readonly FoundRecord[];
  readonly more: boolean;
  readonly next?: string;
  readonly count?: { readonly count: number; readonly more: boolean };
}
export type Unavailable = { readonly unavailable: true };
export interface FoundRecord {
  readonly id: string;
  readonly version: number;
  readonly restricted?: readonly string[];
  readonly [field: string]:
    | readonly string[]
    | Json
    | Unavailable
    | FoundRecord
    | Omit<Page, "next" | "count">
    | undefined;
}
export type Total =
  | { readonly count: "*" | string }
  | { readonly countDistinct: string }
  | { readonly sum: string }
  | { readonly avg: string; readonly digits: number }
  | { readonly min: string }
  | { readonly max: string };
export type GroupPart =
  string | { readonly field: string; readonly by: "day" | "week" | "month" | "year"; readonly zone?: string };
export interface TotalsQuestion {
  readonly from: string;
  readonly where?: unknown;
  readonly groupBy?: readonly GroupPart[];
  readonly totals: Readonly<Record<string, Total>>;
  readonly strong?: boolean;
}
export interface Totals {
  readonly groups: readonly {
    readonly by: readonly (Json | Unavailable)[];
    readonly totals: Readonly<Record<string, Json>>;
  }[];
}
```

`Collection` of RFC 24 gets `find`, `findOne`, `exists` and `totals`. In `data`:

```ts
export interface Asking {
  readonly asker: Asker; // RFC 23
  readonly bearers: readonly Principal[];
  readonly now: string;
  readonly zone: string; // of the workspace
  readonly job?: boolean; // rule 42
}
export interface Finder {
  find(database: Database | Session, workspaceId: string, question: unknown, asking: Asking): Promise<Page>;
  totals(database: Database | Session, workspaceId: string, question: unknown, asking: Asking): Promise<Totals>;
}
export function makeFinder(options: {
  readonly model: Model;
  readonly tables: readonly Table[];
  readonly access: Access;
  /** Rule 25. The first one writes. Each is for HKDF, already for this purpose alone. */
  readonly markKeys: readonly { readonly mark: string; readonly key: CryptoKey }[];
}): Finder;
```

```
packages/core/data/src/find/
  read-question.ts  times.ts  limits.ts  statement.ts  order.ts  mark.ts
  page.ts  include.ts  count.ts  totals.ts  spans.ts
```

## Errors

| Code                        | When                                                                                                                                                                                     | What the caller can do                                           |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `access.denied`             | Rules 11, 49, 50, also for a `from` that names no collection                                                                                                                             | Ask for the right to read this collection                        |
| `input.invalid`             | Rules 1 to 9, 31 and 33, but for a number above a limit                                                                                                                                  | Correct the named place                                          |
| `data.page_mark_invalid`    | Rule 24                                                                                                                                                                                  | Begin with the first page                                        |
| `data.query_too_large`      | A `limit` above 200, more than 3 fields in `sort`, more than 3 levels of `include`, more than 3 parts of `groupBy`. Rules 10, 36, 37, 40, 41, 44 and 55, and the limits of RFC 21 rule 8 | Ask for less. The error names the limit, the number and the part |
| `access.field_not_readable` | Rule 13                                                                                                                                                                                  | Leave out the field                                              |
| `data.query_too_slow`       | Rule 42                                                                                                                                                                                  | Narrow the question, or have an index added                      |

`system.busy` also comes from rules 62, 63 and 65. The codes of the database become those of RFC 23: `workspace.unavailable`, `system.busy`. So nobody gets an empty list or a sum of 0 when the database fails (S-052.2).

## Security and tenancy

- **Nothing hidden shows in a number or an order:** the rights stand in each statement, also for counts, totals and related records, and a field that is not readable everywhere can be neither compared nor sorted by.
- **A mark tells nothing.** It is encrypted and not only signed, because it can hold a value of a record that its owner may not read any more. Its length shows roughly how long the value is.
- **Rights are those of now** for each page. A mark gives none.
- **Workspaces:** each table in each statement is tied (RFC 16 rules 52 to 65), also in inner queries and joins. The workspace is bound to the mark.
- **Time tells a little:** a question that has to look at many hidden records takes longer. The limit of 5 seconds bounds it, and nothing else is done about it.
- **The error of rule 55 tells nothing of a hidden text,** because only those count that whoever asks may read.
- **One company cannot end a server** with long texts (rules 55 and 61 to 63). Whoever reads their answers very slowly holds half of the room at most, and keeps nobody from lists with at most 100,000 bytes of texts. With less than 384 MB for the heap, half of the room is less than one full answer. Then somebody can keep the others from long texts.
- **Many small answers at once** are not covered by this. A thousand of them with 100,000 bytes of texts each, or with as much in other fields, are 100 MB, and take several times that in memory. `core.requestsAtOnce` ([RFC 64](./0064-fair-turns.md) rule 18) is the limit for these: with a small heap, it has to be lower than 1,000. The guide on running an app has to say so.
- **What code keeps for itself counts nowhere:** a route that collects the texts of many questions in a list can fill the memory. `each` is there for that.
- **Somebody can write texts that make a list fail** for all of their company (rule 57). The error says which list, and `select` gives it without the texts.
- **A value in the log:** none. The statement in an error of RFC 16 has placeholders.

## Changes to other RFCs

- **RFC 16 rule 56:** a `select` may have `row_number() over (partition by … order by …)`. It names only columns and `case`, so what is tied does not change.
- **RFC 20 rule 28:** `core.appKey`, a secret. RFC 26 rule 45: `create` writes a random one.
- **RFC 21:** a value can be a time of rule 3. `data` puts the worked out text there before `readCondition` sees it, so conditions that are stored cannot have one yet.
- **RFC 5 and 23:** the examples ask with `exists`. The role of the plugin has to read every record of the collection and of the one that it compares, here holds and tickets, and says so in its manifest.
- **RFC 13 rule 18:** `restricted` is reserved.
- **RFC 24:** `find`, `findOne`, `exists` and `totals` in `Collection`.
- 2026-12-26, rule 46: in code, `find` and `each` take the short form of `findOne` too (#1617). The types accepted it, and a job failed when it ran.

## What we did not choose, and why

| Alternative                                  | Why not                                                                                                                    |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Page numbers alone                           | Simple. But each later page reads all before it, and a record that is added moves the others                               |
| A signed mark that can be read               | No encryption. But it shows a value that the person may not read any more                                                  |
| Marks kept on the server                     | Nothing to encrypt. But each page would write a row                                                                        |
| Reading more, then removing what is hidden   | Simple rules in code. But pages get shorter, counts are wrong, and AUT-02 rules it out                                     |
| Leaving out a sort that is not allowed       | No error. But the list would have another order than the one asked for                                                     |
| One statement with joins for related records | One way to the server. But a ticket with 5 messages and 3 tasks would come 15 times                                        |
| `date_trunc` for months                      | Short. But MariaDB has none, and the two know time zones of different age                                                  |
| `avg` of the database                        | Short. But both round differently                                                                                          |
| A shorter page if the texts are too long     | No list would ever fail. But whoever counts pages with `offset` misses the records that did not fit, and nobody tells them |
| Always asking for the sizes first            | Simple. But one more statement for each small list with a text                                                             |
| Counting only while a question runs          | Less to remember. But a route that waits for another server before it answers holds its texts all that time                |
| Waiting until there is memory (rule 62)      | Fewer errors. But each one that waits holds a connection, and those that it waits for may need one                         |

## Left out

- Links to any record: they come with their saving. A relation with `many` is in [RFC 67](./0067-fields-with-several-links.md).
- Conditions from plugins (FND-19), search by relevance (DAT-34), drafts and languages (S-026, S-044), and deleted records.
- Secrets: no type of field holds one yet (RFC 24 rule 41). When one does, it can stand in no question (S-050).
- How a question is written in an address: the RFC on REST.
- Reading from a copy of the database. What a question promises then stands in [RFC 74](./0074-what-a-read-promises.md) already.
- The zone of a workspace, which is a setting. Until it exists, it is `UTC`.

## How to test it

Everything on both databases, with the same records and the same answers.

| Rules    | Test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 to 10  | Each fault once, and several at once. Each limit, and one above it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 3, 4     | "Today" in `Europe/Berlin` at 23:30 UTC, and on both days when the clock changes. A day in a zone that has no midnight on that date                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 11 to 15 | Somebody who may never read messages: `from: "message"` and `from: "nothing"`, each also with a second fault, and `message.ticket` and `nothing.ticket` in `where` and in `include`: the same answer each time. Generated rules and questions on 200 tickets: the answer equals one worked out in memory with `holds`. A marked value in each hidden field and record: in no answer, count, order or total. Without the right to `customer`, but with that to customers: `include` in both directions, and `customer.name` in a filter and a group, and `customer.number` in an order |
| 16 to 22 | 1,000 tickets, 300 with one priority, a third without a due date, in both directions and with three fields: each exactly once. The same while others change 100 tickets a second: each that kept its place exactly once                                                                                                                                                                                                                                                                                                                                                               |
| 21, 22   | The plan of the first and a later page among 100,000 tickets: it reads the index, and no more than twice the page plus what is hidden                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 23 to 25 | A mark with each byte changed, of another person, agent for another person, workspace and question; after an option moved. Two marks of the same place differ                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 26, 27   | 10,000 and 10,001. Two hidden of 40                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 28 to 37 | `0.10` and `0.20`. A sum of fees with a currency as a group, by `eq`, by `lte`, and by both with the same one; without one, under `or`, under `not`, and with EUR and USD: `input.invalid`. 38 digits, 1,000 times. Averages that end in 5, also negative ones. A month in Berlin. 1,000 groups and 1,001. Three hidden customers: one group, and `countDistinct` the same as without them                                                                                                                                                                                            |
| 38 to 40 | 200 tickets with 0, 1 and 100 messages: one statement for each level. An estimate of 10,000 and 10,001                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 41, 42   | `contains` alone, beside an indexed field, and with that field under `or`. Alone in a question for members, and in the `where` of an included list: allowed. Alone on the name of a member in a question for tickets: refused. A question that takes long: the server no longer works on it                                                                                                                                                                                                                                                                                           |
| 4, 23    | `dueAt` before now, two pages with a second between. A page with `offset`, then its mark                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 22       | On PostgreSQL, the plan by ID, `number`, an optional unique field, `updatedAt`, a required and an optional field, up and down: none sorts the workspace                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 22       | On both databases, all pages one after another give each record once, in the same order: 30 tickets of 3 customers by `customer.number`, pages of 4, one customer hidden. By `status` and then an optional unique field, some without a value, up and down                                                                                                                                                                                                                                                                                                                            |
| 36       | An order of the next month is saved between the two statements: in no group                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 49, 50   | A role that may read every hold and no ticket: `access.denied`. A hold on a ticket in the trash, and a refund of a deleted order, with all rights: true. A hold that is hidden from one of the bearers, and none at all: `access.denied` both times. With the right to read all: true and false                                                                                                                                                                                                                                                                                       |
| 46 to 48 | A ticket made and found in the same action. `findOne` with nothing, one and two that fit, and with `{}`, `undefined` and `null`. `certain` with a hidden refund and without one: `access.denied` both times, and with a system role that reads all, the record `find` with `where: undefined`                                                                                                                                                                                                                                                                                         |
| 51       | A route gives `next` to its caller and takes it back: the second page. The same mark from another person, in another workspace, with another question, and in a route with `runsAs`: `data.page_mark_invalid` each time; two marks whose last records have names of 3 and of 19 letters are equally long, and with 20 letters it is longer                                                                                                                                                                                                                                            |
| 52 to 54 | 401 records with the same value in `sort`: each comes once, on both databases, and the third question is the last. `break` after the first: one question. `limit` in `each`: a `TypeError`. A role that sees 3 of them gets 3                                                                                                                                                                                                                                                                                                                                                         |
| 55 to 60 | On both databases. A page of 200 with 1 MB each, from outside: the error, and what the database sent stays below the limit. A record with more than the limit in its own texts, by itself. 1,500 texts of 100 KB that a condition hides: none of them is sent                                                                                                                                                                                                                                                                                                                         |
| 61 to 65 | A server with 384 MB for its heap, and ten such questions that just fit, at the same moment, of plain letters and of control characters: it lives, and each gets its answer or `system.busy`. The same with a route that waits ten seconds between its question and its answer, with pages of 200 texts of 79 KB that nobody reads, and with 400 pages of 200 texts of 5 KB. A loop in a job while others hold everything for 3 seconds: each record comes once. Several answers that nobody reads, from one company, and a page with long texts for another one: it comes            |

**Rule 58, tried** with 200 records on PostgreSQL 16 and MariaDB 11.8. With 1 MB in each, the statement that gives only sizes takes 0.7 and 78 milliseconds, and the one with all texts 395 and 330. With texts of 2 KB, the condition makes no difference that can be measured. One page of 200 MB ended a server with 384 MB for its heap. **For rule 61,** one answer with 16 MB of text took 61 MB with plain letters, and 98 if each text has one sign of another alphabet. With control characters it took 221, which is why rule 55 counts them as JSON does. **Not tried:** rule 61 in a real server.

**Tried so far,** on PostgreSQL 16 and MariaDB 11.8, 20 times each, rule 36 five times. All passed. The worst time in milliseconds:

| Rule                                       | PostgreSQL | MariaDB | At most |
| ------------------------------------------ | ---------- | ------- | ------- |
| 22, empty ones                             | 0.8        | 9.9     | 50      |
| 22, first and later pages, both directions | 1.8        | 8.5     | 50      |
| 18, by `priority`                          | 25.8       | 46.9    | 500     |
| 36, 1,000 spans as a halving `case`        | 267        | 150     | 2,000   |
| 39, 200 tickets with 100 messages each     | 29.3       | 34.6    | 200     |

Rule 22 was measured twice on PostgreSQL. Without `nulls first` it did not read the index and took up to 21.2. For rule 36, one long `case` took 402 and 1,585, and a joined list 96 and 15,526, which is too slow on MariaDB.

The form of rule 21 is from Q-DAT-10. What was asked, each with 100,000 tickets of which half are hidden:

- Rule 22, first and later pages in both directions. Passed when each reads the index and takes at most 50 milliseconds. Otherwise each part becomes a question of its own to the server, sent at once.
- Rule 18, sorting by `priority`, which no index can help. Passed below 500 milliseconds. Otherwise the place in the order is stored beside the value.
- Rule 36, 1,000 spans over 100,000 orders. Passed below 2 seconds. Otherwise the limit for spans goes down to 366.
- Rule 39, 200 tickets with 100 messages each. Passed below 200 milliseconds.

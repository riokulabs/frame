# RFC 71: Reading records in code, and asking for a right

Status: accepted

Stories: S-050.1, S-025.2, S-109

Decisions used: AUT-02, DEV-01, FND-12 (Agreed); DAT-20 (Recommended)

Decisions added or changed: none

## Summary

Somebody who knows NestJS and not us built a small app. What stopped them was the way in which code asks for records. These forms change now, because after the first release each of them would need a release in which the old and the new one work.

## Example

All repairs of a customer that are not collected, each with its lines. The prices are only for whoever may see all of them:

```ts
export const openRepairs = route("GET /customers/:customer/open-repairs", {
  params: { customer: id("customer") },
  async handle({ params, data, can }) {
    const repairs = await data.repair.find({
      where: { "bicycle.customer": params.customer, status: not("collected") },
      include: { lines: { select: (await can("line.read", "price")) ? ["price"] : ["description"] } },
    });
    return repairs.map(({ id, problem, lines }) => ({ id, problem, lines }));
  },
});
```

In a NestJS service with Prisma 7:

```ts
const repairs = await this.prisma.repair.findMany({
  where: { orgId, bicycle: { is: { customerId } }, status: { not: "collected" } },
  include: { lines: { select: user.roles.includes("boss") ? { price: true } : { description: true } } },
});
```

There, whoever forgets `orgId` shows the repairs of other companies, and a role that gets the right later is forgotten in this line.

## Rules

### A list and a page

1. `find` gives a list of the records, and nothing around it. It is complete, or an error (RFC 27, what a list in code without `limit` is).
2. `find` takes no `limit`, `after`, `offset` or `count`: a `TypeError`, which names `page`.
3. `page` takes a question with these, and gives `{ records, more, next }`, and `count` if it was asked for. Without a `limit`, it throws a `TypeError`.
4. In an `include`, a relation to several records is a list too, and so is a field with several links. With a `limit`, it is `{ records, more }`. `moreHidden` stays beside it (RFC 67 rule 28).
5. `find` and `page` of an opened app and of the kit for tests do the same.
6. Over REST, lists and pages stay as they are. Only the names of rule 17 change there.

### Conditions

7. `not` in the short form is the `not` of RFC 21 rules 14 to 17 and 34. So `not("red")` fits a record whose field is empty. What is unknown stays unknown, and does not fit: an amount in another currency, and what is asked about a hidden record.
8. In the short form, a key can be a path over one or two relations to one record: `"bicycle.customer"`. Each counts for the limit of RFC 21 rule 8, also inside of `some`.
9. A path is empty if its field is empty or there is no record on the way. Then `empty()` and `not("red")` fit. If the caller may not read a record on the way, nothing fits: neither `not("red")` nor `empty()`.
10. `some(values)` stands at a relation from the other side, and fits if one of these records has the values. `none(values)` fits if none has. The values are the short form for that collection. Both stand at a field with several links too, beside `includes` (RFC 67 rules 37 and 38), and `not` can turn each of them around.
11. Only these functions make such a condition. A plain object behind a relation throws a `TypeError`, because it can come out of JSON (RFC 61).
12. A path and `some` or `none` need the same rights as their long form (RFC 27 rule 13), and with `certain`, they are refused in the same way (RFC 27 rule 49).
13. `some()` without an argument means that there is one, and `none()` that there is not. This holds only if the argument is not there at all.
14. `undefined`, `null` or an empty object in `some` or `none`, `undefined` or `null` in `not`, and `undefined` or `null` for a field inside of them throw a `TypeError`, as in `count` (RFC 61). A filter that was forgotten must not find everything.

### Moments

15. `now` and `today` take a length of time in words: `now("-7 days")`, `today("1 week")`. The words are those of `after` in jobs, with a `-` in front for the past, and with weeks. `today` takes only days and weeks. A number is a `TypeError`, and so is more than 10,000 days.
16. `today()` beside a field with a time is the beginning of that day. `now()` beside a field with a day is that day.

### Names of the way back

17. A relation has a name on the other side: the `plural` of its own collection. So with `line.repair`, a repair has `lines`, in `include`, in conditions, in the rules for access and over REST.
18. `"inverse"` in the relation field gives another name, with the form of the name of a field. It is needed if two relations of a collection lead to the same one, and if a relation leads to its own collection: `schema.inverse_needed`, which names both.
19. The name must not be that of a field of the other collection, of another way back there, or a reserved one: `schema.duplicate_name` or `schema.reserved_name`.
20. A relation of a plugin to a collection that is not its own, and each relation to `core.member`, keeps the long name, such as `repair.mechanic`. `inverse` there is `schema.invalid_value`. Otherwise a new plugin could take a name that the app uses.
21. Where a relation has a short name, the long one is refused, with the short one in the message.
22. A new or changed `inverse` needs no migration.

### Asking for a right

23. `can(right, field)` takes a right to read a collection, such as `line.read`. It says whether the caller has this right and can read the field on every record that they may read. That is what a sum and a condition need. Any other right with a field throws a `TypeError`.
24. `can(right)` says whether the caller has the right without a condition and without a restriction. If it depends on the record, the answer is no. It says nothing about single fields: a change of a field that the grant leaves out is refused all the same (`access.field_denied`). The same holds for a right to read, for which rule 23 asks about a field.
25. It asks with the rights that `data` has in the same place, anew at each call. So a token that only reads and the chain of an agent count, and in the route of a plugin also the plugin's own role.
26. Where `data` has the rights of a role alone, `can` throws a `TypeError`: in code with `runsAs`, and in the hooks and jobs of a plugin. "Yes" would be about the role there, and not about the person. The type of such code does not have it. A hook, a service, a `load` and the job of a plugin have it in their type, because nothing there says whose rights they get.
27. If nobody is signed in, the answer is no.
28. A right or a field that does not exist throws a `TypeError`. "No" would hide a slip for ever.
29. A right of `core.` that changes something throws a `TypeError` as well: whether somebody may give a role depends on more than a right (RFC 38 rules 12 to 16).
30. `can` takes no check away. What it allowed is asked again when it happens.

31. If the code ends and nobody waited for the answer of a `can`, the code has failed: a `TypeError` that names the right, the field and the place of the call. A route then answers with `system.unexpected`. An action, and a route with `writes`, answers with `action.failed`, and nothing is saved. Otherwise `if (!can("line.read", "price"))` would never hide the price, because a promise is always true. Each call counts by itself. That holds also if the code ends with `refuse`. A rule around a route fails already at `next()` if nobody waits for one of its calls by then, so nothing behind it runs. Any other error that ends the code first is the answer, because the `await` may stand behind it. Called after the code has ended, such as in the body of a stream, `can` throws a `TypeError`.

### Errors and hooks

31. `DataError` is exported, with `code`, whose type is the list of codes that `data` gives. Code can recognize one with `instanceof`, and cannot make one: `new DataError()` throws a `TypeError`.
32. The types of `defineHook` offer only `at: "before"`, until `change` is built. `inside` and `change` stay as RFC 23 has them.

### The owner

33. The role that every app has is called `core.owner`. What it may do stays (RFC 38). `owner` is a name for the app like any other.
34. No role of an app or a plugin has a name that begins with `core.`.
35. `core.owner` is refused in `runsAs`, with the code that a role that does not exist gives there, and in `core.signUpRole`.
36. `owner` where the app has no such role is refused with a message that names `core.owner`: in a route, a rule, a job, `member add`, an invitation and the kit for tests.
37. `sys_access` gets the column `form`. A database without it is one from before the first release, and is refused (RFC 19 rule 67), in each database that holds a workspace. So is one with a `form` that this release does not know. So a row that says `owner` and means the old role never counts for a role of the app.
38. The code has this name in one constant.

## Tables and types

`sys_access` gets `"form" smallint NOT NULL`, 1 for now.

```ts
export declare function not<const T>(value: T | Comparison<T>): Comparison<T>;
export declare function some<const Values extends object = {}>(values?: Values): Related<Values>;
export declare function none<const Values extends object = {}>(values?: Values): Related<Values>;
export declare function now(add?: SignedDuration): Moment;
export declare function today(add?: `${number} ${"day" | "week"}${"" | "s"}`): Moment;
export type Can = (right: RightName, field?: string) => Promise<boolean>; // beside `data`, and `ctx.can`
```

`Related` stands for nothing by itself: the place where it stands checks its values against the collection behind the relation. A path is checked part by part in the same way. A schema file gets `"inverse"?: string` in a field of the type `relation`.

## Errors

| Code                     | When                                         | What to do                                       |
| ------------------------ | -------------------------------------------- | ------------------------------------------------ |
| `schema.inverse_needed`  | Rule 18                                      | Give one of the two relations an `inverse`       |
| `schema.duplicate_name`  | Rule 19                                      | Give the relation an `inverse` that is free      |
| `access.invalid_rule`    | Rules 34 and 36                              | Take another name, or write `core.owner`         |
| `settings.invalid_value` | Rule 35                                      | Name a role of the app                           |
| `TypeError`              | 2, 3, 11, 14, 15, 21, 23, 26, 28, 29, 31, 39 | Correct the code. The message says what to write |

## Security and tenancy

- **No value that was sent becomes a condition.** What `not`, `some` and `none` make is no plain object, and neither is a `Moment` (rule 11). A whole `where` still takes the long form, which is JSON. The guide says never to hand one on from a request: in code with `runsAs`, a stranger could try out what the role sees.
- **`can` tells nobody more than they may know:** it speaks of the rights of whoever asks, and of no record. A condition that decides is a no, so nobody hears "yes" about a record that is hidden from them.
- **A hidden record answers no question** (rule 9). Otherwise a blocked customer whom the caller may not read would be in a list of those who are not blocked.
- **The old word `owner`** is the one real danger: it would give somebody a role that nobody gave them. Rule 37 refuses the whole database, because no row can say which of the two it means.

## What we did not choose, and why

| Alternative                                         | Why not                                                                                                                                                      |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `is` for a relation to one record                   | A path needs no word, and the newest Prisma dropped `is` for `some` and `none`                                                                               |
| `every`                                             | The word is taken by work at fixed times. `none` with `not` says the same                                                                                    |
| `find` with a `limit`                               | It would give a list that looks complete. That was the mistake                                                                                               |
| `who.roles` in place of `can`                       | A restriction, a token that only reads and an agent would be forgotten, and so would a role that gets the right later                                        |
| `can` for the person in a route with `runsAs`       | It would say no about what `data` gives there, and yes about what it does not. A name for that can come when somebody needs it                               |
| `admin` for the built-in role                       | It is the next word that every app wants                                                                                                                     |
| Conditions as functions, as in the rules for access | They come later, and take the place of the long form in code: `(repair) => repair.status.eq("ready")`. Then there are two forms in code and rules, not three |

## Changes to other RFCs

Each of these rules says that this page changes it. Until its slice is built, this page wins, and the slice then changes the words there.

| Where                                                                                    | What changes                                       | Slice |
| ---------------------------------------------------------------------------------------- | -------------------------------------------------- | ----- |
| RFC 27 rules 39, 46 and 51; RFC 67 rule 30                                               | A list in place of `{ records, more }`, and `page` | c     |
| RFC 27 rules 46 and 47; RFC 61, "Which records"                                          | Moments in words                                   | a     |
| RFC 38 rules 2, 9 and 18; RFC 39 rule 30; RFC 45 rule 43; RFC 50 rule 12; RFC 66 rule 10 | `core.owner` in place of `owner`                   | e     |

The rules of RFC 21 about what is unknown, and rules 37 and 38 of RFC 67, stay as they are.

## Order of building

| Slice | What                     | After                    |
| ----- | ------------------------ | ------------------------ |
| a     | Rules 7 to 16, 31 and 32 |                          |
| b     | Rules 17 to 22           | a                        |
| c     | Rules 1 to 6             | b, and the complete list |
| d     | Rules 23 to 30, and 39   |                          |
| e     | Rules 33 to 38           |                          |

Examples, guides and what `create` writes change with each slice.

## How to test it

| Rules    | Test                                                                                                                                                                                                                                                                                                          |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 to 6   | 60 lines. `find` with each key of a page, and `page` without a `limit`. An `include` with and without a `limit` in one question. The same question over REST, with the short name                                                                                                                             |
| 7 to 14  | Random short conditions against the same in the long form, on both databases, with empty fields, a missing record and a hidden one. A path of three relations. Amounts in two currencies. `undefined`, `null` and `{}` at each place, also inside. A body from JSON at each place where a condition can stand |
| 15, 16   | A clock at midnight, and at the change to summer time. Each word, and wrong ones                                                                                                                                                                                                                              |
| 17 to 22 | One relation, two to the same collection, one to its own, one of a plugin. The name of a field. An `inverse` that changes: `migrate plan` has nothing to do                                                                                                                                                   |
| 23 to 30 | For each kind of caller and each role of the example: `can` for a field says the same as whether a sum is refused, and `can` for an action never says yes where the action is refused                                                                                                                         |
| 33 to 38 | A database from before, in each of two databases of an app with many companies. An app with a role `owner`. The last owner. Each place of rule 36                                                                                                                                                             |

**Tried:** the types of rules 1 to 4, 7, 8, 10, 11 and 15 in a small version with TypeScript 7, with 9 right lines and 10 wrong ones. **Not tried:** how long the editor takes with them in a large app.

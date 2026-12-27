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
3. `page` takes a question with these, and gives `{ records, more, next }`. Without a `limit`, it throws a `TypeError`.
4. In an `include`, a relation to several records is a list too. With a `limit`, it is `{ records, more }`.
5. `find` and `page` of an opened app and of the kit for tests do the same.
6. REST does not change.

### Conditions

7. `not(value)` and `not(comparison)` fit every record that the value or comparison does not fit, so also one whose field is empty.
8. In the short form, a key can be a path over relations to one record: `"bicycle.customer"`, over three relations at most.
9. A path counts as an empty field if there is no record on the way or the caller may not read it. So `not("red")` and `empty()` fit then, and everything else does not.
10. `some(values)` stands at a relation to several records, and fits if one of them has these values. `none(values)` fits if none has. The values are the short form for that collection. Without an argument, `some()` means that there is one, and `none()` that there is not.
11. Only these functions make such a condition. A plain object behind a relation throws a `TypeError`, because it can come out of JSON (RFC 61).
12. A path and `some` or `none` need the same rights as their long form (RFC 27 rule 13), and with `certain`, they are refused in the same way (RFC 27 rule 49).

### Moments

13. `now` and `today` take a length of time in words: `now("-7 days")`, `today("1 week")`. The words are those of `after` in jobs, with a `-` in front for the past, and with weeks. `today` takes only days and weeks. A number is a `TypeError`.
14. `today()` beside a field with a time is the beginning of that day. `now()` beside a field with a day is that day.

### Names of the way back

15. A relation has a name on the other side: the `plural` of its own collection. So with `line.repair`, a repair has `lines`, in `include`, in conditions, in the rules for access and over REST.
16. `"inverse"` in the relation field gives another name. It is needed if two relations of a collection lead to the same one, and if a relation leads to its own collection: `schema.inverse_needed`, which names both.
17. The name must not be that of a field of the other collection, of another way back there, or a reserved one: `schema.duplicate_name` or `schema.reserved_name`.
18. A relation of a plugin to a collection that is not its own, and each relation to `core.member`, keeps the long name, such as `repair.mechanic`. `inverse` there is `schema.invalid_value`. Otherwise a new plugin could take a name that the app uses.
19. Where a relation has a short name, the long one is refused, with the short one in the message.
20. A new or changed `inverse` needs no migration.

### Asking for a right

21. `can(right, field)` says whether this field can be read on every record that the caller may read. That is what a sum and a condition need.
22. `can(right)` says whether the caller has the right without a condition and without a restriction. If it depends on the record, the answer is no.
23. It asks with the rights that `data` has in the same place, anew at each call. So a token that only reads, the chain of an agent and a plugin's own role count.
24. In code with `runsAs`, `can` throws a `TypeError`: `data` has the rights of the role there, and "yes" would be about the role and not about the person. The type of such a route does not have it.
25. If nobody is signed in, the answer is no.
26. A right or a field that does not exist throws a `TypeError`. "No" would hide a slip for ever.
27. A right of `core.` that changes something throws a `TypeError` as well: whether somebody may give a role depends on more than a right (RFC 38 rules 12 to 16).
28. `can` takes no check away. What it allowed is asked again when it happens.

### Errors and hooks

29. `DataError` is exported, with `code`, whose type is the list of codes that `data` gives. Code can catch it with `instanceof`.
30. The types of `defineHook` offer only `at: "before"`, until `change` is built. `inside` and `change` stay as RFC 23 has them.

### The owner

31. The role that every app has is called `core.owner`. What it may do stays (RFC 38). `owner` is a name for the app like any other.
32. No role of an app or a plugin has a name that begins with `core.`.
33. `core.owner` is refused in `runsAs` and in `core.signUpRole`.
34. `owner` where the app has no such role is refused with a message that names `core.owner`: in a route, a rule, a job, `member add`, an invitation and the kit for tests.
35. `sys_access` gets the column `form`. A database without it is one from before the first release, and is refused (RFC 19 rule 67), in each database that holds a workspace. So a row that says `owner` and means the old role never counts for a role of the app.
36. The code has this name in one constant.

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

| Code                     | When                         | What to do                                       |
| ------------------------ | ---------------------------- | ------------------------------------------------ |
| `schema.inverse_needed`  | Rule 16                      | Give one of the two relations an `inverse`       |
| `schema.duplicate_name`  | Rule 17                      | Give the relation an `inverse` that is free      |
| `access.invalid_rule`    | Rules 32 and 34              | Take another name, or write `core.owner`         |
| `settings.invalid_value` | Rule 33                      | Name a role of the app                           |
| `TypeError`              | 2, 3, 11, 13, 19, 24, 26, 27 | Correct the code. The message says what to write |

## Security and tenancy

- **Nobody can send a condition.** What `not`, `some` and `none` make is no plain object, and neither is a `Moment` (rule 11).
- **`can` tells nobody more than they may know:** it speaks of the rights of whoever asks, and of no record. A condition that decides is a no, so nobody hears "yes" about a record that is hidden from them.
- **A path tells nothing of a hidden record:** it looks like one that is not there (rule 9), as in the order of a list.
- **The old word `owner`** is the one real danger: it would give somebody a role that nobody gave them. Rule 35 refuses the whole database, because no row can say which of the two it means.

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

Where one of these still has the old form, this page wins until its slice is built, which changes the words there.

- **RFC 13:** `inverse` in a relation field. Rule 18 of RFC 13 reserves nothing new.
- **RFC 21 rule 3, RFC 22 rule 11, RFC 27 rules 11, 13 and 39, RFC 67 rule 33:** the name from the other side, in each place where it is written. `related(record, "lines")` in a rule for access.
- **RFC 27 rules 46 and 51:** `page` takes what `find` took. A mark is one of `page`.
- **RFC 38, 39, 45 and 66:** `core.owner` in place of `owner`.
- **RFC 46:** the types of a path, and the short names in `links`.
- **RFC 61:** `not`, `some`, `none` and paths in the short form, and moments in words in place of `today(-7)`.

## Order of building

| Slice | What                     | After                    |
| ----- | ------------------------ | ------------------------ |
| a     | Rules 7 to 14, 29 and 30 |                          |
| b     | Rules 15 to 20           | a                        |
| c     | Rules 1 to 6             | b, and the complete list |
| d     | Rules 21 to 28           |                          |
| e     | Rules 31 to 36           |                          |

Examples, guides and what `create` writes change with each slice.

## How to test it

| Rules    | Test                                                                                                                                                                                                                     |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1 to 6   | 60 lines. `find` with each key of a page, and `page` without a `limit`. An `include` with and without a `limit` in one question. The same question over REST as before                                                   |
| 7 to 12  | Random short conditions against the same in the long form, on both databases, with empty fields, a missing record and a hidden one. A path of four relations. A body from JSON at each place where a condition can stand |
| 13, 14   | A clock at midnight, and at the change to summer time. Each word, and wrong ones                                                                                                                                         |
| 15 to 20 | One relation, two to the same collection, one to its own, one of a plugin. The name of a field. An `inverse` that changes: `migrate plan` has nothing to do                                                              |
| 21 to 28 | For each kind of caller and each role of the example: `can` for a field says the same as whether a sum is refused, and `can` for an action never says yes where the action is refused                                    |
| 31 to 36 | A database from before, in each of two databases of an app with many companies. An app with a role `owner`. The last owner. Each place of rule 34                                                                        |

**Tried:** the types of rules 1 to 4, 7, 8, 10, 11 and 13 in a small version with TypeScript 7, with 9 right lines and 10 wrong ones. **Not tried:** how long the editor takes with them in a large app.

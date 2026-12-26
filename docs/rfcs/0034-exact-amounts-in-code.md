# RFC 34: Exact amounts in code

Status: accepted

Stories: S-017.2 for sums in code, S-017.3 for adding in code, S-017.4

Decisions used: UCS-04, DAT-16, CON-16, BEH-01

Decisions added or changed: none. It changes RFC 14, 23 and 24, as listed under "Changes to other RFCs"

## Summary

Code reads a price as the text `"19.99"`. To calculate with it, code makes a `decimal` of it, which adds and multiplies with all its digits. Only two things can lose a digit: rounding and dividing. Both need a rule that stands in the definition of the code that does it, so that anybody can look up how a cent came about.

## Example

```ts
import { Decimal, defineAction, Money, target } from "@scope/sdk";

export const discount = defineAction("order.discount", {
  summary: "Take 10 % off an order",
  input: { order: target("order") },
  output: {},
  writes: ["order.price"],
  rounds: { price: { digits: 2, rule: "half away from zero" } },
  risk: "low",
  async run(ctx, { order }) {
    const { price } = await ctx.data("order").get(order);
    const exact = Decimal.from(price).times("0.9"); // 53.973 for 59.97
    await ctx.data("order").update(order, { price: ctx.round(exact, "price") }); // 53.97
  },
});
```

Without `ctx.round`, the action fails with `decimal.rounding_needed`, and nothing is saved. The catalog shows `price: 2 digits, half away from zero` for `order.discount`.

A service says it in the same way, and whoever uses it has nothing to say:

```ts
export const pricing = service(
  "pricing",
  { rounds: { tax: { digits: 2, rule: "half away from zero" } } },
  ({ round }) => ({
    taxOn: async (net: Money) => round(net.times("0.19"), "tax"),
  }),
);
```

`Money.from({ amount: "10", currency: "EUR" }).plus({ amount: "7", currency: "USD" })` throws `money.currency_mismatch`.

## Rules

### Values

1. `Decimal.from(value)` takes a text, a whole number for which `Number.isSafeInteger` holds, a `bigint`, or a `Decimal`. A text has the form of RFC 14 rule 45 for a `decimal`, with any number of digits up to rule 6. Anything else throws a `TypeError`, also the number `19.99`: it is not exactly 19.99 any more.
2. `Money.from(value)` takes `{ amount, currency }`, or a `Money`. The amount is as in rule 1, and the currency is three letters A to Z.
3. Both are frozen, and each operation gives a new one. Where a method takes a `Decimal` or a `Money`, it also takes what `Decimal.from` or `Money.from` takes.
4. The text of a `Decimal` has no zeros at the end of its fraction, no point without digits after it, and no negative zero. `String(value)` and `JSON.stringify` give that text. For a `Money`, `JSON.stringify` gives `{ amount, currency }`. `String(fee)` throws a `TypeError`, because a text such as `[object Object]` would end up in a mail: write `fee.amount` and `fee.currency`.
5. `Number(value)`, `value + 1` and `value < other` throw a `TypeError` for both: JavaScript would calculate with a rounded number or compare texts.
6. A value has at most 1,000 digits as it is written out in full, with every zero, also one that stands right behind the point. So `0.1` times itself 1,000 times ends in time, although only one digit of it is not a zero. An operation that would give more throws a `RangeError` in place of the result. The numbers that go in have at most 1,000 digits too, so this takes no time. A text with more characters than a value can have is refused by its length, before anything reads it. In a text, each written digit counts, so `1.` with 1,000 zeros is refused too: a `RangeError`. So no input makes a server calculate for minutes.

### Calculating

7. `plus`, `minus`, `times`, `negated` and `absolute` of a `Decimal` are exact, however many digits the result has.
8. `Decimal.sum(values)` adds up a list. For an empty one it is 0. A text in place of the list throws a `TypeError`: otherwise `"123"` would give 6.
9. `compare` gives -1, 0 or 1. `equals` says whether both are the same number: `12.5` equals `12.50`.
10. `plus`, `minus`, `compare` and `equals` of a `Money` need the same currency. Otherwise they throw `money.currency_mismatch`. That holds also when an amount is 0.
11. `times` of a `Money` takes a `Decimal`. `negated` and `absolute` are as in rule 7.
12. `Money.sum(values, currency)` adds up a list. The currency is named, so that an empty list has one too. Another one in the list gives `money.currency_mismatch`.

### Rounding

13. There are three rules: `half away from zero`, `half to even` and `toward zero`. No default exists.
14. `rounds` stands in the definition of an action, a hook, a route, a job or a service. It has a name for each way in which this code rounds, with `digits`, 0 to 38, and `rule`. A name matches `^[a-z][a-zA-Z0-9]*$`. Another value stops the start with the code that each other mistake in such a definition has: `action.invalid_definition`, `action.invalid_hook`, `route.invalid`, `job.invalid_definition` or `service.invalid`. In a service, `rounds` stands in an object between the name and the function. In `provide(capability, { rounds }, create)` it stands in the same place, so the service of a plugin that works out taxes rounds too. Code that runs as a job after an event is a job here, once there are subscriptions.
15. `round(value, name)` rounds a `Decimal` or the amount of a `Money` to these digits by this rule, and gives the same kind. It stands where the code finds `data` and `use`: as `ctx.round` in an action and a hook, also in a before hook, and as `round` in the object of a route, a job and a service.
16. `divide(value, by, name)`, in the same places, divides a `Decimal` or the amount of a `Money` by a `Decimal`, and rounds the exact quotient once. To divide by 0 throws a `RangeError`.
17. No other function rounds or divides. A name that is not in `rounds` throws `action.undeclared`, and in a route that only reads this is a mistake of the code like any other. The report names the piece of code and the name. A before hook with `optional: true` is passed over then, as for each other mistake in it (RFC 23 rule 24).
18. **Each piece of code has the `rounds` of its own definition, and no others:** an action that is called with `ctx.run`, a hook, and a service, whoever uses it. So an action does not repeat what a service in it says, and a service cannot use a name of the action. `load` and a rule around a route have none: they ask a service.
19. The catalog has `rounds` of an action. Those of hooks stand apart, in `hookRounds` of the `Runner`: one entry for each hook with `rounds`, with its owner, its ID and what it is on, sorted by ID. Whoever shows an action also shows the hooks on it, and the change hooks on a field that it may write, each with its ID. So two hooks may use the same name for a way to round. For a route with `writes`, its action has them. Those of the other routes, of the jobs and of the services stand in `rounds` of the `Runner`, one entry for each, with its kind, its owner and its name, sorted by these. A service that was made with `provide` has the name of its capability there, and its owner is the plugin or the app that provides it.
    - **Which services an action uses is not known before it runs.** So whoever shows how an action rounds shows below it, under words such as "if it uses them", each service that has `rounds`, with every rule and its digits. This holds for an action without `rounds` too: otherwise it would look as if nothing was rounded there.
20. What code rounds without these functions, such as with `toFixed`, cannot be seen. The guide says so. It also says that `sort()` without a function puts `10` before `9`, because JavaScript sorts by the text, and shows `sort((a, b) => a.compare(b))`.

### Saving

21. `data` takes a `Decimal` for a field of the type `decimal`, a `Money` for one of the type `money`, and a `Decimal` as an amount of `add`. So does `output` of an action for its values. The same holds for every other place where code of the app or of a plugin hands over a value for a field of these types: the input of `ctx.run`, of a transition and of a job. It becomes its text before anything checks it, so all that follows, such as a stored job, is as if code had written the text. What comes from outside is JSON and never one of these.
22. A value with more digits after the point than the field has gives `decimal.rounding_needed`. One with zeros in the additional places fits. One with too many digits before the point gives `action.failed` (RFC 24 rule 23), also if it has too many after the point: rounding would not help. In a condition, such as one of `find`, it gives `decimal.rounding_needed` too: a rounded value would find other records.
23. A text from code with too many digits gives `action.failed` as before: only a value of rule 21 shows that code calculated.
24. If the code of an action or a hook ends with `decimal.rounding_needed` or `money.currency_mismatch`, or one that it called does, the caller gets this code. Nothing is saved. The message of both codes names the action, has the number of the request ([RFC 30](./0030-what-a-running-app-shows.md) rule 1), and no amount. For `decimal.rounding_needed` the report also names the field. The caller hears the field only if they may read it, because the action may write one that they do not know of. For `money.currency_mismatch` there is none: the two met in code.
    - **The same holds for every other piece of code in a request:** a route, also one that only reads, `load`, a rule around a route, and a service that one of them uses. So the same line of code gives the same answer, whether the route saves something or not, and also if it stands in a condition.
    - **Without an action, the message names the route,** with its method and its address as the app wrote it, such as `GET /prices/:price`. It never names a service, a plugin or a rule around the route: these are names from inside the app. The report has them.
    - **It is reported each time as a fault of the app,** also from a route that only reads, although the status is 422.
    - **What the caller can do** is to tell the operator the number in the message. Nobody asks them to send fewer digits: they may have sent no number at all.
    - **A before hook with `optional: true` that ends so is passed over,** and the report says it (RFC 23 rule 24). It is the same if the amount in the input that it returns has too many digits: this input is checked as a part of the hook. So a hook that works out a price that has to be right is not `optional`, and the guide says that.

### For people to read

26. `format(language)` of a `Money` writes it as people do in this language: `€120.00` for `en`, `120,00 €` for `de`. It has as many digits after the point as the currency, or as many as the amount if that has more. Nothing is rounded. `data` gives plain text (rule 21), so there it is `Money.from(total).format("en")`.
27. A language that Node.js does not have throws a `TypeError`, and so does anything that is no name of a language. Without that, it would be written in the language of the server. An amount with more than 308 digits before the point or 100 after it throws a `RangeError`, because Node.js cannot show all of them. Neither error shows the amount.

### Where it lives

25. `Decimal`, `Money` and the arithmetic are in `contracts`, beside the helpers `decimal` and `money` for the fields of an action (RFC 14), and `sdk` passes them on. They use `BigInt`, and no package from outside. `data` works out the average of RFC 27 with the same function as rule 16.

## Tables and types

No tables. In `contracts`:

```ts
export type RoundingRule = "half away from zero" | "half to even" | "toward zero";
export interface Rounding {
  readonly digits: number;
  readonly rule: RoundingRule;
}
export type DecimalInput = string | number | bigint | Decimal;
export interface Decimal {
  plus(other: DecimalInput): Decimal;
  minus(other: DecimalInput): Decimal;
  times(other: DecimalInput): Decimal;
  negated(): Decimal;
  absolute(): Decimal;
  compare(other: DecimalInput): -1 | 0 | 1;
  equals(other: DecimalInput): boolean;
  toString(): string;
  toJSON(): string;
}
export type MoneyInput = Money | { readonly amount: DecimalInput; readonly currency: string };
export interface Money {
  readonly amount: Decimal;
  readonly currency: string;
  plus(other: MoneyInput): Money;
  minus(other: MoneyInput): Money;
  times(factor: DecimalInput): Money;
  negated(): Money;
  absolute(): Money;
  compare(other: MoneyInput): -1 | 0 | 1;
  equals(other: MoneyInput): boolean;
  format(language: string): string;
  toJSON(): { readonly amount: string; readonly currency: string };
}
export const Decimal: {
  from(value: DecimalInput): Decimal;
  sum(values: Iterable<DecimalInput>): Decimal;
};
export const Money: {
  from(value: MoneyInput): Money;
  sum(values: Iterable<MoneyInput>, currency: string): Money;
};
export class AmountError extends Error {
  readonly code: "decimal.rounding_needed" | "money.currency_mismatch";
}
```

`ActionContext` of RFC 23, the context of a before hook, and the objects of a route, a job and a service get:

```ts
round<T extends Decimal | Money>(value: T, name: RoundingName): T;
divide<T extends Decimal | Money>(value: T, by: DecimalInput, name: RoundingName): T;
```

`Runner` of RFC 23 gets `readonly hookRounds: readonly HookRounds[]` and `readonly rounds: readonly CodeRounds[]`:

```ts
export interface HookRounds {
  readonly owner: string;
  readonly hook: string; // its ID
  readonly on: string; // the action, or the field of a change hook
  readonly rounds: Readonly<Record<string, Rounding>>;
}
export interface CodeRounds {
  readonly kind: "route" | "job" | "service";
  readonly owner: string;
  readonly name: string; // of a route its method and address
  readonly rounds: Readonly<Record<string, Rounding>>;
}
```

`RoundingName` is the names in `rounds` of this definition, so that the compiler refuses another one. Without `rounds`, there is none.

The functions that `data` and `ctx` share are not passed on by `sdk`:

```ts
export function divideExactly<T extends Decimal | Money>(value: T, by: DecimalInput, rounding: Rounding): T;
export function roundExactly<T extends Decimal | Money>(value: T, rounding: Rounding): T;
```

## Errors

| Code                        | When            | What the caller can do                                                            |
| --------------------------- | --------------- | --------------------------------------------------------------------------------- |
| `decimal.rounding_needed`   | Rule 22         | For the developer: name a rule in `rounds` and use it                             |
| `money.currency_mismatch`   | Rules 10 and 12 | Choose records in one currency. For the developer: add up each currency by itself |
| `action.undeclared`         | Rule 17         | For the developer: add the name to `rounds`                                       |
| `action.invalid_definition` | Rule 14         | For the developer: correct the named place                                        |
| `action.invalid_hook`       | Rule 14         | The same                                                                          |

A `TypeError` and a `RangeError` of rules 1 to 6 and 16 are mistakes in code: `action.failed`.

## Security and tenancy

- **What errors tell:** neither code gives an amount or a currency. That two currencies met tells the caller something only if a record was read that they may not see. An action that reads such records with a role of its own has to decide what it says, as for each other answer.
- **Time:** rule 6 limits what one operation can cost.
- **Repeat, retry, two at once:** nothing is stored here.

## What we did not choose, and why

- **An outside package for decimals.** They round by themselves when a value gets long, by a setting for the whole process. Then rule 7 would not hold, and one plugin could change how another one rounds.
- **A rule for the whole app.** Then a changed setting would change old calculations, and the action would not show it.
- **A default rule.** The one who reads the bill would never know that somebody chose it.
- **`toFixed(2)` on a value.** It is short, but it is just the hidden rounding that S-017.4 forbids.
- **Dividing exactly, with fractions.** 10 / 3 would stay exact for longer. But sooner or later it has to be rounded, and what is stored in between could not be shown.

## How to test it

| Rules     | Cases                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1 to 6    | `19.99` as a number, `"1e3"`, `"007"`, `" 1"`, `""`, `NaN`, 2^53: refused. `"-0.00"` is `"0"`. `Decimal.from("2") < Decimal.from("10")` throws. 1,000 digits, and one more. `0.1` times itself until it is refused. A text of 100 MB: refused at once                                                                                                                                                                                                                                                                                                                                                                                           |
| 7 to 12   | Three times `19.99` is `59.97`. 10,000 generated amounts added here and in both databases. 10 EUR and 7 USD, 0 EUR and 7 USD, an empty list                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 13 to 20  | `0.125` and `-0.125` with two digits by each rule. The example. 10 divided by 3, by 0. Two hooks of different plugins on one action, both with `rounds.price`: both are shown. Generated cases against whole numbers, a part of them exactly halfway. A name that is missing. A service with `rounds`, used by a route that only reads, by an action and by a job: the same cent each time, and none of the three has to say anything. The same with `provide`. An action without `rounds` in an app with this service: whoever looks it up sees the rule of the service. A name of the action in the service, and the other way round: refused |
| 21 to 24  | `53.973`, `53.970` and a text `"53.973"` into a field with two digits. The same in `add`, in an output, in a hook, and in an action that another one calls. A filter with too many digits in a route that only reads, and in one with `writes`: the same 422, and both in the report with the field. An optional before hook that returns a price with 3 digits: passed over and reported, and the action runs with the input as it was. The same hook without `optional`: refused, nothing saved                                                                                                                                               |
| 26 and 27 | EUR, JPY and KWD, `en`, `de` and `ar-EG`, below zero, more digits than the currency has. Amounts of every length up to 999 digits: each digit is there, or it throws. A language that is not there, `en_US`, an empty text                                                                                                                                                                                                                                                                                                                                                                                                                      |

Tried on Node.js 26.15.1: adding, multiplying, rounding and dividing as above gave the same as fractions in Python in 120,157 generated cases, 2,583 of them exactly halfway.

## Changes to other RFCs

- **RFC 14:** a definition may have `rounds` (rule 3), and `CatalogAction` has it as `readonly rounds: Readonly<Record<string, Rounding>>`, sorted by name.
- **RFC 23:** `ActionContext` has `round` and `divide`, `HookEffects` has `rounds`, `Runner` has `hookRounds`, and `runAction` gives the two codes of rule 24.
- **RFC 24:** values and amounts from code can be a `Decimal` or a `Money` (rule 21).

## Left out

- Conditions on money, in a filter, a role or a restriction (S-017.3): the second half, with a change to RFC 21.
- Sharing 10 EUR among three so that no cent is lost. It can be built with `divide` and `minus`.
- Exchange rates and taxes (S-017).
- `round` in `load` and in rules around a route (rule 18).

## Changes

- 2026-12-23, the functions are called `Decimal.from` and `Money.from`. `contracts` has `decimal` and `money` already, for the fields of an action. Rules 6 and 8 say what a text with many zeros and a text in place of a list give.
- 2026-12-23: `divideExactly` takes a `Money` too, and `roundExactly` stands beside it, as they were built.
- 2026-12-23, rule 6: the length of a sum is known only after it.
- 2026-12-26, rules 21 and 22: also the input of actions and jobs that code calls, and conditions.
- 2026-12-26, rules 14 to 19 and 24: routes, jobs, services and before hooks round in the same way, each by its own definition. Prices are worked out in services, and only actions could round. And a route that only reads gives the same codes.
- 2026-12-26, rule 24: the message has the number of the request, because it is what the caller can tell the operator.
- 2026-12-26, rules 26 and 27: `format` of a `Money`. Each app wrote its own code for digits and separators.

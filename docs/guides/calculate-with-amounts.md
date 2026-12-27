# Calculate with amounts

> **There is a newer page about this:** [Amounts of money](../../site/data/money.md).

A price comes to your code as a text, such as `"19.99"`. JavaScript would calculate with a number that is a little off. `Decimal` and `Money` keep all digits, and a digit is lost only where you say how.

```ts
import { Money, service } from "@unpublished/sdk";

export const pricing = service(
  "pricing",
  { rounds: { tax: { digits: 2, rule: "half away from zero" } } },
  ({ round, divide }) => ({
    taxOn: async (net: Money) => round(net.times("0.19"), "tax"),
    perPerson: async (total: Money, people: number) => divide(total, people, "tax"),
  }),
);
```

- **`Money.from({ amount: "10", currency: "EUR" })`** is an amount with its currency, and `Decimal.from("0.19")` a number. Both have `plus`, `minus`, `times`, `compare` and `equals`. Two currencies are never added up: that gives `money.currency_mismatch`.
- **`rounds` names each way in which this code rounds,** with 0 to 38 `digits` after the point and one of three rules: `half away from zero`, `half to even` or `toward zero`. There is no default, so whoever asks how a cent came about finds the answer in the definition.
- **`round(value, name)` and `divide(value, by, name)`** use it. Dividing rounds once, from the exact result.

## Where you can round

| In            | Where `rounds` stands                          | How you call it                    |
| ------------- | ---------------------------------------------- | ---------------------------------- |
| An action     | Beside `writes`                                | `ctx.round`, `ctx.divide`          |
| A before hook | Beside `on`                                    | `ctx.round`, `ctx.divide`          |
| A route       | Beside `handle`                                | `round` and `divide` in its object |
| A service     | In an object between the name and the function | `round` and `divide` in its object |

**Each of them has only its own names.** Whoever uses a service says nothing about how it rounds. A `load` and a rule around a route have none: let them ask a service. A name that is not there gives `action.undeclared` in an action, and nothing is saved.

## Show an amount to people

```ts
const { total } = await data.invoice.get(id);
Money.from(total).format("en"); // €120.00
Money.from(total).format("de"); // 120,00 €
```

- **It has as many digits as the currency,** and more if the amount has more: `€0.0051`. Nothing is rounded, so round first if you want fewer.
- **A record gives plain text,** so `Money.from` stands before it. What you have calculated has `format` already.
- **A language that Node.js does not have is refused,** such as `"xx"`, and `"en_US"` with an underscore. Otherwise your customer would get the language of the server. If the language comes from a person, choose one that is there first:

  ```ts
  const [language = "en"] = ["de", "en", "fr"].filter((one) => one === asked);
  ```

- **The text is for reading only.** Do not compare it, save it or calculate with it: it has spaces at which no line breaks, and a later Node.js may write it in another way.

## What you may meet

- **`decimal.rounding_needed`:** you want to save an amount, or search with one, that has more decimal places than the field. Nothing is rounded without a word, so round it first. A field of the type `money` has four.
- **What rounds without `rounds` is seen by nobody,** such as `toFixed`. Do not use it for amounts.
- **`sort()` without a function puts `10` before `9`,** because JavaScript sorts by the text. Write `amounts.sort((a, b) => a.compare(b))`.

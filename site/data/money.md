# Amounts of money

A field of the type `money` holds an amount with its currency. In your code, `Money` calculates with it exactly, because JavaScript would not: `0.1 + 0.2` is `0.30000000000000004`.

```ts title="services/taxes.ts"
import { Money, service } from "@unpublished/sdk";

const rounds = { tax: { digits: 2, rule: "half away from zero" } } as const;

export const taxes = service("taxes", { rounds }, ({ data, round }) => ({
  async totalWithTax(invoice: string) {
    const { total } = await data.invoice.get(invoice);
    const net = Money.from(total);
    const tax = round(net.times("0.19"), "tax");
    return { net, tax, gross: net.plus(tax) };
  },
}));
```

```ts title="routes/taxes.ts"
import { id, route } from "@unpublished/sdk";
import { taxes } from "../services/taxes.ts";

export const withTax = route("GET /invoices/:invoice/with-tax", {
  params: { invoice: id("invoice") },
  handle: ({ params, use }) => use(taxes).totalWithTax(params.invoice),
});
```

For 120 euros:

```json
{
  "net": { "amount": "120", "currency": "EUR" },
  "tax": { "amount": "22.8", "currency": "EUR" },
  "gross": { "amount": "142.8", "currency": "EUR" }
}
```

## The value

| Where                | Form                                                                              |
| -------------------- | --------------------------------------------------------------------------------- |
| In JSON and in input | `{ "amount": "120.00", "currency": "EUR" }`. The amount is a text, never a number |
| From a record        | The same, with four digits: `{ amount: "120.0000", currency: "EUR" }`             |
| Calculated           | A `Money`. You can return it, and give it to `create` and `update` as it is       |

An amount has at most 15 digits before the point and 4 behind it. A currency is three capital letters. The framework does not check whether there is such a currency.

**Two texts for one amount:** a record gives `"120.0000"`, and a `Money` gives `"120"`. Compare amounts with `equals`, and never as texts.

## Calculate

```ts
const price = Money.from({ amount: "19.99", currency: "EUR" });
price.times(3); // 59.97
price.plus({ amount: "5", currency: "EUR" }); // 24.99
price.compare({ amount: "20", currency: "EUR" }); // -1
Money.sum(prices, "EUR"); // Of a list, also of an empty one.
```

| Method                        | Gives                                             |
| ----------------------------- | ------------------------------------------------- |
| `plus(other)`, `minus(other)` | A `Money`. Both need the same currency            |
| `times(factor)`               | A `Money`. The factor is a text or a whole number |
| `negated()`, `absolute()`     | A `Money`                                         |
| `compare(other)`              | `-1`, `0` or `1`, for `sort` too                  |
| `equals(other)`               | `true` or `false`                                 |
| `format("en")`                | A text for people: `€120.00`                      |
| `amount`, `currency`          | The two parts                                     |

`Decimal` does the same for numbers without a currency, such as hours or weights, but for `format`: `Decimal.from("1.5").times("0.1")`.

**Give a factor as a text,** `"0.19"`, or as a whole number. A number such as `0.19` ends with an error, because JavaScript cannot keep it exactly.

To add up records, do not read them: `data.invoice.sum("total", { status: "open" }, { currency: "EUR" })` lets the database do it, exactly.

## Round and divide

`times` never rounds, and there is no `dividedBy`. Whatever loses a digit has to say how, in `rounds`:

```ts
const rounds = { share: { digits: 2, rule: "half away from zero" } } as const;
// In the function:
divide(total, 3, "share"); // 100 / 3 = 33.33
round(net.times("0.19"), "tax");
```

| `rule`                  | 2.345 | 2.355 | -2.345 | For                                       |
| ----------------------- | ----- | ----- | ------ | ----------------------------------------- |
| `"half away from zero"` | 2.35  | 2.36  | -2.35  | What most people know from school         |
| `"half to even"`        | 2.34  | 2.36  | -2.34  | Long lists, where errors have to even out |
| `"toward zero"`         | 2.34  | 2.35  | -2.34  | Cutting off                               |

`digits` is 0 to 38. There is no usual rule, so whoever asks how a cent came about finds the answer in your code.

| `rounds` stands in                                          | You get `round` and `divide`   |
| ----------------------------------------------------------- | ------------------------------ |
| A route, a job                                              | In what `handle` or `run` gets |
| An [action](../core/actions.md), a [hook](../core/hooks.md) | In `ctx`                       |
| A [service](../core/services.md#amounts-of-money)           | In what `create` gets          |

Three shares of 33.33 are 99.99. The cent that is left over is yours to give to somebody: `total.minus(share.times(2))` for the last one.

## Show it to people

```ts
Money.from(total).format("en"); // €120.00
Money.from(total).format("de"); // 120,00 €
```

It has as many digits as the currency has, and more if the amount has more. Nothing is rounded. The text is only for reading: do not save it or compare it.

## Errors

| `code`                    | When                                                                  | What to do                  |
| ------------------------- | --------------------------------------------------------------------- | --------------------------- |
| `decimal.rounding_needed` | You save an amount with more digits than the field has: 4 for `money` | `round` it first            |
| `money.currency_mismatch` | You add or compare two currencies                                     | Convert one, with a rate    |
| `input.invalid`           | The caller sent a number in place of a text, or a wrong currency      | `faults` says what is right |

The first two are faults of your code: the caller hears 422 with the number of the request, and no details.

**The framework cannot see what you round in another way,** such as with `toFixed` or `Number(amount)`. Do not do that with money.

## Related

- [Services](../core/services.md) · [Collections and fields](./collections.md#types)
- Reference: [Types of fields](../reference/field-types.md)

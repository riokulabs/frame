# S-017: Exact amounts

Status: accepted

Decisions used: DAT-01, DAT-04, DAT-11 (Agreed); DAT-16, DAT-20, UCS-04 (Recommended)

## Purpose

Computers count 0.1 and 0.2 as 0.30000000000000004. Over a year, such sums no longer match the bank.

A **decimal** is a number with a fixed count of digits after the point, its **scale**. **Money** is an amount together with its
currency. In the examples, `price` is a decimal with 10 digits, 2 of them after the point, and `fee` is money.

S-020 describes both fields, S-050 says how one asks for totals, and S-025 who may read and do what.

## Stories

### S-017.1: Save what was entered

As a member, I get back what I entered or hear why not, so that nothing is cut off in silence.

Acceptance criteria:

- Given `"19.99"` as the price, when I save and read it, then it is the text `"19.99"`. For `"19.9"` it is `"19.90"`, and for `"-0"` it
  is `"0.00"`
- Given a decimal with 38 digits, when I save and read it, then every digit is the same
- Given `"1.2345"` as the price, when I save it, then it fails with `input.invalid`, the error says that 2 digits after the point are
  allowed, and nothing is saved. Nine digits before the point fail too
- Given the number `19.99` instead of a text, or `"1e3"`, `"NaN"`, `"1,5"`, `"+1"`, `"007"`, `" 1"` or an empty text, when I send it,
  then it fails with `input.invalid`
- Given a fee of `"0.0125"` and `"EUR"`, when I save and read it, then it is the same. A fifth digit after the point is refused
- Given a fee without a currency, or with `"eur"`, `"€"` or `"EURO"`, when I save it, then it fails with `input.invalid`
- Given I change a fee and send only its amount, when I save it, then it fails with `input.invalid`

### S-017.2: Get the same sum everywhere

As a member, I get the sum that one gets on paper, so that a customer with a calculator agrees.

Acceptance criteria:

- Given 100,000 prices of `"0.01"`, when I ask for the sum, then it is `"1000.00"`
- Given three days at `"19.99"`, when an action adds them up and when a list does, then both say `"59.97"`
- Given the same 10,000 generated amounts, when they are added up, filtered and sorted in PostgreSQL, in MariaDB and in code of the
  framework, then all three give the same
- Given prices of `"1.00"`, `"1.00"` and `"1.01"`, when I ask for the average with 2 digits, then it is `"1.00"`. If I do not say how
  many digits, it fails with `input.invalid`
- Given a sum with more than 38 digits, when I ask for it, then I get every digit (S-050.4). When an action saves it in a field that is too
  small, then the action fails with `action.failed`, and nothing is saved: whoever ran it sent nothing wrong
- Given I may not read `price` on every record, when I ask for its sum, then it fails with `access.field_not_readable`
- Given I may see 3 of 10 fees, when I ask for sums, then only the 3 count, and a currency that only hidden ones have is not named

### S-017.3: Never mix currencies

As a member, I see each currency on its own, so that every sum means something.

Acceptance criteria:

- Given fees of 10 EUR, 5 EUR and 7 USD, when I ask for the sum for each currency, then I get 15 EUR and 7 USD
- Given the same fees, when I ask for one sum without a group for each currency and without naming one, then it fails with `input.invalid`. That
  holds also when all are in EUR
- Given I filter by the amount of a fee, or ask for the smallest, largest or average one, without naming a currency or grouping by it, when I ask, then
  it fails with the same code. With EUR named, only fees in EUR count
- Given I sort by a fee, when I ask, then it fails with the same code: money has no order (S-050)
- Given a role or a restriction compares an amount and names no currency, when the app is checked, or the role is saved in a workspace, then it fails
  with `access.invalid_rule`
- Given a role may pay back "up to 100 EUR", or "not above 100 EUR", when its holder pays back 100 KWD, then it fails with
  `access.denied`
- Given a restriction "at most 100 EUR", when somebody pays back 5 USD, then it fails with `access.restricted`: what cannot be compared, a grant does
  not allow and a restriction refuses, as for a missing value (S-025.4)
- Given an action adds 10 EUR and 7 USD, when it runs, then it fails with `money.currency_mismatch`

### S-017.4: See how something was rounded

As a member, I can find out how an amount was rounded, so that I can explain a cent.

Acceptance criteria:

- Given 10 % off `"59.97"`, when an action works it out with the rule "half away from zero" and 2 digits, then the price is `"53.97"`
- Given `"0.125"` with 2 digits, when it is rounded, then "half away from zero" gives `"0.13"`, "half to even" gives `"0.12"`, and
  "toward zero" gives `"0.12"`. For `"-0.125"` the results are the same with a minus
- Given an action works out a value that has too many digits and names no rule, when it runs, then it fails with
  `decimal.rounding_needed`, and nothing is saved
- Given an action that rounds, when I look it up in the list of actions, then I see each rule and its digits. If its code rounds in another way than
  it says, it fails with `action.undeclared` (S-051.4)

## Limits

- A decimal has 1 to 38 digits in all. Money has up to 15 before the point and 4 after it (DAT-16).
- The rules are the three above. The framework never picks one. An average is the exception: it uses "half away from zero".
- A currency is three capital letters. Nothing checks that it exists, or how many digits it usually has.
- **A demand for a second person** above an amount follows the same rule once there is one: what cannot be compared needs the second person.
- **If several errors apply,** the order of S-049 or S-050 holds.
- Rounding each line and rounding the sum can differ. The app developer chooses.

## Both databases

No difference may be seen. Where one of them would cut off, round or warn, the framework refuses first.

## Not included

- Exchange rates, taxes, units, and how amounts are written in each country.
- Keeping the exact value beside a rounded one.
- How an action names its rule. It comes with the design, as an addition to S-022.

## Open questions

None.

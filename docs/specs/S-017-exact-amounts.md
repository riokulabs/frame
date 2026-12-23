# S-017: Exact amounts

Status: draft

**Waits for Q-DAT-10:** do both databases give the same results on their oldest and newest versions? It passed for filters, sorting and
writes, but its report is not accepted yet. It did not test sums, averages or 38 digits: S-017.1 and S-017.2 have to.

## Purpose

Computers count 0.1 and 0.2 as 0.30000000000000004. Over a year, such sums no longer match the bank.

A **decimal** is a number with a fixed count of digits after the point, its **scale**. **Money** is an amount together with its
currency. In the examples, `price` is a decimal with 10 digits, 2 of them after the point, and `fee` is money.

Follows UCS-04, DAT-01, DAT-04, DAT-11, DAT-16, DAT-20, CON-16, S-020, S-022 and S-025.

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
- Given a sum with more than 38 digits, when I ask for it, then it fails with `query.sum_too_large`
- Given I may not read `price`, when I ask for its sum, then it is refused as for any hidden field
- Given I may see 3 of 10 fees, when I ask for sums, then only the 3 count, and a currency that only hidden ones have is not named

### S-017.3: Never mix currencies

As a member, I see each currency on its own, so that every sum means something.

Acceptance criteria:

- Given fees of 10 EUR, 5 EUR and 7 USD, when I ask for the sum for each currency, then I get 15 EUR and 7 USD
- Given the same fees, when I ask for one sum, then it fails with `query.currency_needed`. That holds also when all are in EUR
- Given I filter or sort by the amount of a fee, or ask for the smallest, largest or average one, without naming one currency, when I
  ask, then it fails with the same code. With EUR named, only fees in EUR count
- Given a role, a restriction or a demand for a yes compares an amount and names no currency, when the app is checked, then it fails
  with `access.invalid_rule`
- Given a role may pay back "up to 100 EUR", or "not above 100 EUR", when its holder pays back 100 KWD, then it fails with
  `access.denied`
- Given "above 100 EUR needs a second person", when the amount is 5,000 USD, then it needs one too. A restriction on an amount in EUR
  refuses one in USD
- Given an action adds 10 EUR and 7 USD, when it runs, then it fails with `money.currency_mismatch`

### S-017.4: See how something was rounded

As a member, I can find out how an amount was rounded, so that I can explain a cent.

Acceptance criteria:

- Given 10 % off `"59.97"`, when an action works it out with the rule "half away from zero" and 2 digits, then the price is `"53.97"`
- Given `"0.125"` with 2 digits, when it is rounded, then "half away from zero" gives `"0.13"`, "half to even" gives `"0.12"`, and
  "toward zero" gives `"0.12"`. For `"-0.125"` the results are the same with a minus
- Given an action works out a value that has too many digits and names no rule, when it runs, then it fails with
  `decimal.rounding_needed`, and nothing is saved
- Given an action that rounds, when I look it up in the list of actions, then I see its rule and the digits

## Limits

- A decimal has 1 to 38 digits in all. Money has up to 15 before the point and 4 after it (DAT-16).
- The rules are the three above. The framework never picks one. An average is the exception: it uses "half away from zero".
- A currency is three capital letters. Nothing checks that it exists, or how many digits it usually has.
- Rounding each line and rounding the sum can differ. The app developer chooses.

## Both databases

No difference may be seen. Where one of them would cut off, round or warn, the framework refuses first.

## Not included

- Exchange rates, taxes, units, and how amounts are written in each country.
- Keeping the exact value beside a rounded one.

## Open questions

- The report of Q-DAT-10.
- The plan does not say what a condition gives for another currency. Proposed: what cannot be compared allows nothing and demands
  everything, as S-025 does for a missing value.
- UCS-04 names no rounding rules. Proposed: the three above, and "half away from zero" for averages.

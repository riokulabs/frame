# Tent rental: give each thing out once

A small app that rents out tents and folding chairs. A tent goes to one booking at a time, with two hours for cleaning behind it, and of ten chairs never more than ten are out. No code asks whether something is free: it stands in `schema/`, as `takes`.

[Give something out once](../../docs/guides/give-something-out-once.md) starts this app and goes through it, step by step.

| File                                    | What it is                                                                                   |
| --------------------------------------- | -------------------------------------------------------------------------------------------- |
| `schema/booking.json`                   | Takes a tent for a period. Canceled, it gives the tent back                                  |
| `schema/loan.json`                      | Takes some of the chairs that a stock has                                                    |
| `schema/tent.json`, `schema/stock.json` | What is given out. Nothing special stands there                                              |
| `access/roles.ts`                       | A clerk sees everything. A customer sees their own bookings, and hears nothing of the others |
| `tests/tents.test.ts`                   | Ten people ask for one tent at the same moment, and more                                     |
| `migrations/`                           | How the tables come to be. A command wrote it                                                |
| `compose.yaml`, `database-accounts.sh`  | A database for development. Those with `mariadb` in their name do the same with MariaDB      |

**You run the tests.** This starts PostgreSQL and MariaDB with Podman, and removes both at the end. Type it in the folder of the clone, two above this one:

```sh
node scripts/check/databases/run.ts "examples/tent-rental/tests/*.test.ts"
```

You cannot install the framework yet, so this runs only inside a clone of this repository.

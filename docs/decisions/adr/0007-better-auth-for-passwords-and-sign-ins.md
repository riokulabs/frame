# ADR 0007: Better Auth stays, for passwords and sign-ins

Status: accepted, 2026-12-23

Register ID: IDN-03 (the text stays, and it stays Agreed)

Replaces: nothing. It answers what a failed trial left open

## What made us decide

The [trial of Better Auth](../../spikes/Q-IDN-2-sign-in.md) (Q-IDN-2) failed by the mark that was written down before it. IDN-03 is Agreed, so only the owner of the project could say whether it still holds.

**What held,** on PostgreSQL 16, MariaDB 11.8, MariaDB 12.3 and Galera with one writer: no sign-in was accepted in a wrong realm in 10,000 mixed requests, no ended one of 700 was accepted, and nobody got two users in 3,000 sign-ups.

**The two misses that count:**

1. On PostgreSQL and on MariaDB 11.8, 4 of 50 new people who came through a company got no user, because all 20 of their sign-ins were refused. The load on the two providers was probably the reason. That is not fully shown.
2. On MariaDB 11.8, one conflict in the database ended as an error whose text was not kept. It is probably a link that was used twice at once, which is refused rightly. That is not shown either.

Four more conflicts, on MariaDB 12.3 and Galera, count as missed by the wording and were right answers.

## Options

| Option                                        | What it costs                                                                                                                                             |
| --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Go on with it, for passwords and sign-ins** | We know of one conflict that nobody can explain. The library belongs to a company, so it has to stay replaceable                                          |
| Another library                               | The whole trial again, and signing in waits for it. Nothing shows that another one does better                                                            |
| Our own code                                  | Little for passwords alone. Passkeys, second proofs and the accounts of companies follow, and each is a place for a mistake that lets the wrong person in |
| Go on with it for companies as well           | Miss 1 is about exactly that                                                                                                                              |

## Decision

Better Auth is used for passwords and sign-ins. How people sign in through their company is decided on its own, later.

RFC 45 keeps it small: two functions of the library, behind a contract of ours. Users, links, sign-ins and the cookie are ours. So another library changes one package.

## What this affects

- **IDN-07** (every call passes our guard), **IDN-08** (one instance for each realm) and **IDN-15** (a second provider before the first release): still hold.
- **IDN-13** (sign-in for the programs of others) and **EVO-13** (the first release has sign-in): still hold. Whether that release has sign-in through a company is open with the rest of it.
- **The specs of signing in** wait for this trial. The parts on passwords and sign-ins no longer do. The accounts of a company still do.

## What would change our mind

- A conflict that ends as an error in the tests of RFC 45, on any supported database.
- An update of the library that asks for more than the calls that RFC 45 lists, for a password alone.
- A severe flaw without a fix within a week.

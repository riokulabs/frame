# ADR 0006: Every change is an action, and reading is not

Status: accepted, 2026-12-23

Register ID: BEH-01 and CON-01 (new wording, both stay Agreed)

Replaces: "Every operation is an action with one definition" and "Protocols are optional edge packages that can only run actions"

## What made us decide

Taken by the letter, both sentences say that a list of tickets is an action too. RFC 25, 27 and 36 say something else, and are right: a question has a form of its own, changes nothing, and needs no transaction, no hook and no entry in the history. An edge hands over both. Two people could read the old sentences and build two different things.

## Options

| Option                         | What it costs                                                                                               |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------- |
| Leave the words                | Each new design has to explain why it does not follow them                                                  |
| Make reading an action as well | One word for all. But then each list has a place for hooks, a repeat key and a risk, and none of them helps |
| **Say what is meant**          | Two sentences change, and nothing that is built                                                             |

## Decision

- **BEH-01:** every change is an action with one definition. Reading is not an action.
- **CON-01:** protocols are optional edge packages that can only run actions and ask questions.

The rights are the same on both ways: a question goes through the access rules as an action does (RFC 22), and an edge cannot get around either.

## What this affects

All that rests on the two still holds, because it speaks of changes or of what an edge may not do:

- **On BEH-01:** AIN-01, AIN-02, AIN-05, BEH-04, BEH-06, BEH-08, BEH-19, CON-04, DAT-18, DAT-19, DAT-37, DEV-03, DEV-07, DEV-08, DSN-10, EXP-05, FND-12, OPS-05, TEN-11, UCS-03 and UCS-07.
- **On CON-01:** AIN-01, CON-02, CON-04, DAT-20 and EXP-01. DAT-20, the document for questions, was at odds with the old words and is not with the new ones.
- **RFC 23, 25, 27, 36 and 37** stay as they are.
- **Four pages** still have the old words when this is merged, and get the new ones in a change of their own: `branches/06-behavior/actions-states-and-automation.md`, `branches/06-behavior/README.md`, `branches/11-trust/threats-and-defaults.md` and `branches/01-foundation/fields-types-and-additions.md`.

## What would change our mind

A question that has to change something, for example to count what somebody was shown. That would be an action, and not a reason for a third kind.

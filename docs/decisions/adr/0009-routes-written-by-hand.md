# ADR 0009: An app may have routes written by hand

Status: accepted, 2026-12-24

Register ID: CON-01 (new wording, stays Agreed)

Replaces: "Protocols are optional edge packages that can only run actions and ask questions"

## What made us decide

A framework in which nobody can write an address of their own is none. A page that needs a project and its unpaid invoices, a webhook, a redirect or a file had no place. [RFC 6](../../rfcs/0006-rest-mcp-and-errors.md) left routes out on purpose: they drift away from the rules for access. That danger is real, and the answer to it is a route that cannot get around them.

CON-01 is Agreed, so the owner of the project decided it.

## Options

| Option                                     | What it costs                                                                                                                       |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------- |
| No routes, as before                       | Whoever needs one runs a second server beside ours, without our rights and history                                                  |
| Routes with the database in their hands    | The usual way. Each forgotten condition shows one customer the data of another                                                      |
| **Routes with the rights of whoever asks** | A design and a package more. An app can still hand out what it got from elsewhere, or what a system role may read: that is its code |

## Decision

**CON-01:** protocols are optional edge packages that can only run actions and ask questions. An app may also have routes written by hand. They reach records only with the rights of whoever asks or of a named role, and each change of records in them is an action.

BEH-01 (every change is an action) stays as it is: a route that changes something is an action with an address. [RFC 58](../../rfcs/0058-routes.md) has the rules.

## What this affects

Directly, and each still holds:

- **AIN-01** (a few generic tools for assistants): a route with `writes` is an action. An assistant can run it once the app opens this way.
- **CON-02** (published standards, one model for errors): routes answer with the same form of errors.
- **CON-04** (fields of an input have roles): the version and the repeat key come from the same headers.
- **DAT-20** (one document for questions): code in a route asks with it.
- **EXP-01** (the admin uses only the public API): nothing changes.

Further away, **CON-03** (unknown input is refused) holds for our own types. Where a developer uses a schema of another library, or says `unchecked`, they decide that for this one route.

`branches/11-trust/threats-and-defaults.md` still has the old words when this is merged, and gets the new ones in a change of its own.

**RFC 6** says that nobody designs routes by hand. RFC 58 replaces this sentence.

## What would change our mind

Apps in which one customer saw the data of another through a route, although nobody used a system role there.

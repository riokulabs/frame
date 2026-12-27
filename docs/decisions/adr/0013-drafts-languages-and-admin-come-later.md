# ADR 0013: Drafts, content in several languages and the admin come after version 1, as plugins

Status: accepted, 2026-12-26

Register ID: EVO-15 (new)

Replaces: the stages Drafts and First apps of the earlier plan, as far as they put these three into version 1

## What made us decide

The plan had drafts and languages in the core and a first admin in version 1. These matter for a content system. Somebody who chooses a framework to write their own routes and services asks first whether the core is right, fast and hard to break, and whether they can put an app online with it. Both cannot come first.

## Options

| Option                                            | What it costs                                                                                                                                                              |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| All three in version 1, as planned                | Version 1 waits for screens, a UI kit and stored layers. The core gets less attention in the time when changing it is still cheap                                          |
| After version 1, without a thought for them now   | The cheapest today. Drafts change how a record is stored and read, so adding them later could break the core for everybody who has data by then                            |
| **After version 1, and the core gets the places** | Whoever needs drafts, languages or an admin waits, or writes their own. The places have to be designed before a plugin uses them, so one of the three may still find a gap |

## Decision

Drafts, content in several languages and the admin come after version 1, each as a plugin. Before version 1, the core gets the places that they need, so that none of them has to change it later.

What an app says itself in the language of its reader, such as texts of the app, mails, dates and amounts, is something else and stays in version 1. So does the small screen to look at records while an app is built ([S-102](../../specs/S-102-look-at-the-data.md)).

## What this affects

- **DAT-12**, drafts and languages are layered rows: still holds as the way to store them. Who stores them changes: [RFC 44](../../rfcs/0044-drafts-and-languages.md) puts them into the core, and nothing of it is built. It is designed again before anybody builds it. [S-026](../../specs/S-026-publish-many-changes-at-once.md) and [S-044](../../specs/S-044-read-a-language-that-was-agreed-on.md) say that a part can be built now. That no longer holds, and they are corrected in a change of their own.
- **DAT-40**, translated fields and locale layers: still holds, and comes with them.
- **EXP-01**, the admin uses only the public API: still holds, and matters more, because the admin is now a plugin like any other.
- **EXP-02**, the schema builder writes local files first: still holds. The builder comes with the admin, and no longer in version 1.
- **FND-04**, plugins provide and require capabilities: still holds.
- **EVO-13**, the first public release has no admin: still holds.
- **AIN-14**, approval on the command line until the admin exists: still holds, for longer.
- **UCS-08**, a plugin of version 1 serves a test application: still holds. The [list of plugins](../../use-cases/plugin-catalog.md) for version 1 was made for the earlier plan and has to be chosen again.

## What would change our mind

Building the places shows that drafts cannot be added without changing how every record is stored. Then their storage has to be in the core before version 1, and only their screens and rules come later.

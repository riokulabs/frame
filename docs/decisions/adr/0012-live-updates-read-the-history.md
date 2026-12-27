# ADR 0012: Live updates read the history, and not a feed

Status: accepted, 2026-12-26

Register ID: CON-12 (the words stay, and it rests on DAT-13 in place of CON-09)

Replaces: "One ordered feed supplies webhooks, replay and live updates", as far as live updates are meant

## What made us decide

A page that shows invoices wants to hear when one changes. The plan took this from the ordered feed of each company: a position for every change, so that a page can go on where it stopped. When we designed live updates, it turned out that a page needs neither the order nor the positions. It has to read the records again anyway after a gap, because it shows how they are now, and not what happened.

## Options

| Option                                                       | What it costs                                                                                                                                                                                                                                |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The feed, for webhooks and live updates alike                | Three tables, a row more for each save, and a job that gives positions. An app that only wants live pages pays all of it. The row is written "only if somebody reads the feed", and with a stream nobody knows that before somebody opens it |
| **The history that is there, looked at once a second**       | A question each second for each server with an open stream. A change can be told twice. A save that takes longer than 90 seconds would be missed until the page reads again, and none may take longer than 5                                 |
| Signals between the servers, such as `NOTIFY` or another one | Fast. But MariaDB has none, and a second program beside the database is what OPS-02 avoids                                                                                                                                                   |

## Decision

A server that has open streams asks the history of the changes once a second, and tells each listener what they may read now ([RFC 68](../../rfcs/0068-live-updates.md)). There are no positions, and nothing goes on after a gap: the page reads again.

The feed stays as designed (CON-09, RFC 63 section 2) and comes with webhooks.

## What this affects

- **CON-12**, Server-Sent Events that carry signals only: still holds. It no longer needs CON-09.
- **CON-09**, positions after the commit: still holds, for webhooks and for reading events.
- **EXP-14**, presence is a plugin and change signals are shared: still holds.
- **DAT-13**, one commit record feeds audit, events and history: still holds. Live updates read it directly.
- **Webhooks and live pages still agree** on what happened, because both come from the same history.

## What would change our mind

The look once a second costs a database more than a tenth of its work with 200 busy companies. Or a program, and not a page, needs every single change in order over a stream: then it reads the feed.

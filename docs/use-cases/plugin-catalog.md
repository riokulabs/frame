# Plugin catalog

The catalog has 50 plugins. A plugin enters version 1 only when a test application uses it (UCS-08).

**The 19 that are marked for version 1 were chosen for an earlier plan,** with an admin and three other test applications. They are chosen again: drafts and everything for the admin come after version 1 ([ADR 13](../decisions/adr/0013-drafts-languages-and-admin-come-later.md)).

## Rules

- Every plugin uses `core.data`. It is listed only where little else is needed.
- Capability names are proposals. `core.*` names mark core parts or interfaces that the core defines. The plugins for approvals and calendars fill two of those interfaces. Two core names are new here: `core.allocations` and `core.extensions`.
- "Later" means first-party after version 1. "Community" means useful, but best owned by someone with domain knowledge.
- A version 1 plugin requires only version 1 plugins and core capabilities. A script checked this, and found no loops or missing names.
- Existing pages already list many of these. This page adds their dependencies and what each one proves.
- Use case codes are explained on the use case overview. TKT is ticketing.

## Work and process

| Plugin and purpose                                                       | Provides        | Requires                                           | Used by                           | When      | Proves                                                                 |
| ------------------------------------------------------------------------ | --------------- | -------------------------------------------------- | --------------------------------- | --------- | ---------------------------------------------------------------------- |
| **Automation rules.** Runs actions when an event matches conditions      | work.rules      | `core.changes`, `core.conditions`, `core.jobs`     | TKT, CRM, IDP, AGT, PIM, GAM      | Version 1 | Cause, depth and budgets are enough for a rule engine outside the core |
| **Approvals.** Requests, delegates and records decisions on one revision | core.holds      | `core.states`, `core.actions`                      | AGT, CAS, GRC, CMS, ERP, TKT, GAM | Version 1 | A held action can wait and resume without a private hook               |
| **Pausable clocks.** Measures elapsed time with several pause reasons    | work.clocks     | `core.states`, `core.jobs`, `core.calendar`        | TKT, FSM, CAS                     | Version 1 | Clocks need no private core access                                     |
| **Assignment and routing.** Claims, offers and capacity                  | work.assignment | `core.conditions`, `core.jobs`, `core.allocations` | TKT, FSM, CAS, AGT                | Version 1 | An offer is an expiring claim plus a policy                            |
| **Tasks and checklists.** Small work items attached to any record        | work.tasks      | core.data                                          | CRM, FSM, EVT, GRC, LMS           | Later     | Any-record links work with access rules                                |
| **Durable workflows.** Multi-step processes with waits and undo steps    | workflow.runs   | `core.states`, `core.jobs`, `core.actions`         | MKT, LMS, IDP, CAS                | Later     | Long processes work without long transactions                          |

## Content and catalogs

| Plugin and purpose                                                         | Provides             | Requires                                     | Used by                      | When      | Proves                                                 |
| -------------------------------------------------------------------------- | -------------------- | -------------------------------------------- | ---------------------------- | --------- | ------------------------------------------------------ |
| **Drafts.** Draft beside published, with scheduling                        | content.drafts       | `core.layers`, `core.states`, `core.jobs`    | CMS, PIM, LMS, GAM           | Version 1 | Layers are usable by a normal plugin, then by its fork |
| **Releases.** Groups changes and publishes them together                   | content.releases     | `core.layers`, `content.drafts`, `core.jobs` | CMS, PIM, GAM                | Version 1 | Change sets stay consistent across record types        |
| **Categories and tags.** Tree editing, ordering and tag merging            | content.taxonomy     | `core.data`, `core.identity`                 | CMS, PIM, LMS, COM, MKT, INF | Version 1 | Trees need only a stored path in the core              |
| **Completeness rules.** Scores records against required values per channel | content.completeness | `core.conditions`, `core.extensions`         | PIM, CMS                     | Later     | Conditions work on runtime fields                      |

## Communication and community

| Plugin and purpose                                                           | Provides        | Requires                                                     | Used by                                | When      | Proves                                                       |
| ---------------------------------------------------------------------------- | --------------- | ------------------------------------------------------------ | -------------------------------------- | --------- | ------------------------------------------------------------ |
| **Threads and comments.** Comments, internal notes and replies on any record | comm.threads    | `core.data`, `core.changes`                                  | TKT, CMS, CRM, COM, GRC, AGT, INF, GAM | Version 1 | One plugin can attach to every collection without editing it |
| **Notifications.** Preferences, templates, digests and delivery              | comm.notify     | `core.changes`, `core.jobs`                                  | TKT, CMS, BKG, COM, LMS, GRC, EVT, GAM | Version 1 | Fan-out respects read access when it is sent                 |
| **Email channel.** Sends and receives mail with threading                    | comm.email      | `core.secrets`, `core.identity`, `core.jobs`, `comm.threads` | TKT, CRM, CAS                          | Version 1 | Inbox handling and external IDs remove duplicates            |
| **Chat connectors.** Posts to and reads from chat tools                      | comm.chat       | `core.secrets`, `core.jobs`, `comm.threads`                  | TKT, IDP, AGT                          | Later     | A second channel needs no change to threads                  |
| **Moderation.** Reports, queues, holds and sanctions                         | comm.moderation | `core.holds`, `comm.threads`                                 | COM, GAM, MKT                          | Later     | Restrictions can come from plugin data                       |
| **Reputation and badges.** Points, levels and earned roles                   | comm.reputation | `ledger.entries`, `work.rules`, `core.access`                | COM, LMS, GAM                          | Community | A plugin can supply grants without raising its own access    |

## Money, stock and allocation

| Plugin and purpose                                               | Provides            | Requires                                                 | Used by                      | When      | Proves                                                        |
| ---------------------------------------------------------------- | ------------------- | -------------------------------------------------------- | ---------------------------- | --------- | ------------------------------------------------------------- |
| **Ledger entries.** Append-only entries, reversals and balances  | ledger.entries      | core.data                                                | ERP, BKG, MKT, COM, GAM, INF | Version 1 | Append-only collections and stored totals that can be rebuilt |
| **Pricing.** Price lists by date, group and quantity             | money.pricing       | `core.data`, `data.effective`                            | MKT, BKG, EVT, ERP           | Later     | Dated values without overlap, exact decimals                  |
| **Taxes.** Calculates tax through a replaceable provider         | money.tax           | money.pricing                                            | MKT, BKG, EVT, ERP           | Community | A calculation can be an outside capability                    |
| **Invoices.** Draft, issue, credit and lock                      | money.invoices      | `ledger.entries`, `number.strict`, `core.states`         | BKG, ERP, MKT, FSM, EVT      | Version 1 | A locked record stays locked on every path                    |
| **Payments.** Hosted payment pages and provider events           | money.payments      | `core.secrets`, `core.jobs`, `money.invoices`            | BKG, MKT, EVT, COM           | Later     | An outside result updates data once, without card data        |
| **Subscriptions.** Periods, renewals, changes and grace          | money.subscriptions | `money.payments`, `core.jobs`, `core.states`             | COM, LMS, MKT                | Later     | Many timers on one date run fairly                            |
| **Stock.** Locations, movements, on hand and reserved            | stock.levels        | `core.allocations`, `ledger.entries`, `content.taxonomy` | ERP, MKT, BKG, FSM           | Later     | Quantity allocation and a ledger can share a transaction      |
| **Reservations.** Availability, buffers, holds and calendars     | time.reservations   | `core.allocations`, `core.calendar`, `core.jobs`         | BKG, EVT, FSM                | Version 1 | Overlap safety is the same on both engines                    |
| **Units of measure.** Converts and displays quantities           | data.units          | core.data                                                | ERP, PIM, FSM, IOT           | Later     | A plugin can add a field type with its own conversion         |
| **Strict numbering.** Issues numbers without gaps for one series | number.strict       | core.allocations                                         | BKG, ERP, CAS, EVT           | Version 1 | A serial guarantee can be opt-in and limited to one series    |

## Time and place

| Plugin and purpose                                                      | Provides       | Requires                              | Used by            | When      | Proves                                                   |
| ----------------------------------------------------------------------- | -------------- | ------------------------------------- | ------------------ | --------- | -------------------------------------------------------- |
| **Business calendars.** Opening hours, holidays and duration arithmetic | core.calendar  | core.data                             | TKT, BKG, FSM, CAS | Version 1 | A core interface can have a plugin as its default driver |
| **Effective dates.** Values valid for a period, with as-of reads        | data.effective | `core.allocations`, `core.conditions` | ERP, BKG, COM, INF | Later     | Periods work in conditions and in memory                 |
| **Places and distance.** Points, areas and nearby search                | geo.places     | `core.conditions`, `core.data`        | FSM, IOT, MKT, CRM | Later     | A plugin can add a condition operator to SQL and memory  |

## Assets, sources and integration

| Plugin and purpose                                                  | Provides        | Requires                                                     | Used by                      | When      | Proves                                                    |
| ------------------------------------------------------------------- | --------------- | ------------------------------------------------------------ | ---------------------------- | --------- | --------------------------------------------------------- |
| **Asset custody.** Check-out, return, condition and acceptance      | asset.custody   | `core.allocations`, `ledger.entries`, `core.states`          | INF, BKG, FSM, LMS           | Later     | History of who held what comes from normal parts          |
| **Sync engine.** Mapping, field ownership and conflict policy       | sync.engine     | `core.identity`, `core.changes`, `core.jobs`, `core.secrets` | CRM, PIM, INF, IDP, ERP, GAM | Later     | Two owners can share one record without loops             |
| **Source catalogs.** Owns a set of records from one source          | sync.sources    | sync.engine                                                  | IDP, INF, IOT, PIM, GAM      | Later     | A full refresh handles missing records safely             |
| **Network addressing.** Prefixes, addresses and uniqueness by scope | asset.network   | `core.allocations`, `core.data`                              | INF, GAM, IDP                | Community | A domain-specific value type fits the plugin interface    |
| **Device records.** Enrolment, latest state and commands            | device.registry | `core.auth`, `core.jobs`, `core.states`                      | IOT, GAM, INF                | Later     | Machine principals work without member records            |
| **Metrics bridge.** Queries an outside time-series store            | metrics.bridge  | `core.secrets`, `core.edges`                                 | IOT, INF, IDP, GAM           | Later     | Outside data appears beside a record without being copied |

## Agents

| Plugin and purpose                                                          | Provides     | Requires                                     | Used by                 | When      | Proves                                           |
| --------------------------------------------------------------------------- | ------------ | -------------------------------------------- | ----------------------- | --------- | ------------------------------------------------ |
| **Agent runs.** Stores goals, steps, tool calls, cost and result            | agent.runs   | `core.changes`, `core.actions`, `core.holds` | AGT, TKT, IDP           | Version 1 | Agent work is audited like human work            |
| **Agent memory.** Reviewed facts with source, scope and expiry              | agent.memory | `core.data`, `core.search`, `agent.runs`     | AGT, TKT, CRM           | Later     | Stored text can stay untrusted through retrieval |
| **Extraction and drafting.** Fills fields and suggests replies from content | agent.assist | `core.files`, `core.jobs`, `agent.runs`      | TKT, CRM, GRC, PIM, AGT | Later     | Generated values never replace a person's value  |

## Trust, documents and people

| Plugin and purpose                                                      | Provides       | Requires                                      | Used by                           | When      | Proves                                               |
| ----------------------------------------------------------------------- | -------------- | --------------------------------------------- | --------------------------------- | --------- | ---------------------------------------------------- |
| **Record sharing.** Grants access to one record                         | access.sharing | core.access                                   | CRM, CAS, CMS, AGT, TKT           | Version 1 | A grant source can compile into the query plan       |
| **Portal access.** Invitations, self sign-up and narrow outside roles   | access.portal  | `core.auth`, `core.access`                    | TKT, BKG, EVT, CAS, COM, GAM, GRC | Version 1 | Thousands of outside people stay scoped members      |
| **Forms.** Public and signed-in forms that create records               | data.forms     | `core.edges`, `core.conditions`, `core.files` | CAS, EVT, TKT, LMS, CRM           | Later     | Anonymous input can use the strict write path        |
| **Documents.** Renders a frozen PDF or file from a record               | doc.render     | `core.files`, `core.jobs`                     | BKG, ERP, CAS, EVT, GRC, LMS      | Later     | Heavy rendering stays outside web processes          |
| **Signatures and acceptance.** Records who accepted which exact version | doc.accept     | `core.files`, `core.changes`, `doc.render`    | CAS, GRC, FSM, INF                | Community | Acceptance can bind to a file hash and revision      |
| **Evidence and controls.** Links evidence to controls with review dates | trust.evidence | `core.files`, `core.jobs`, `core.holds`       | GRC, INF, IDP                     | Community | Any-record links and append-only data carry an audit |
| **Legal hold.** Stops retention from deleting chosen records            | trust.hold     | `core.data`, `core.jobs`                      | CAS, GRC, LMS                     | Later     | A plugin can block deletion but never force it       |

## Views and reporting

| Plugin and purpose                                               | Provides        | Requires                          | Used by                           | When      | Proves                                                     |
| ---------------------------------------------------------------- | --------------- | --------------------------------- | --------------------------------- | --------- | ---------------------------------------------------------- |
| **Saved views.** Shared filters, columns and boards              | view.saved      | core.conditions                   | CRM, TKT, PIM, AGT, BKG, INF, CMS | Version 1 | Stored conditions survive field renames                    |
| **Reporting rollups.** Totals by day, week or group for reports  | data.rollups    | `core.changes`, `core.jobs`       | ERP, BKG, COM, LMS, TKT           | Later     | Whole buckets can be recalculated after late changes       |
| **Dashboards.** Charts over rollups and bounded totals           | view.dashboards | `data.rollups`, `core.conditions` | CRM, ERP, TKT, BKG                | Later     | Reporting obeys access on every total                      |
| **Presence.** Shows who is viewing or editing                    | view.presence   | `core.signals`, `core.cache`      | TKT, CMS, CAS                     | Later     | Temporary state never reaches the main database            |
| **Offline kit.** Local store, queue, replay and conflict screens | sync.offline    | `core.changes`, `core.actions`    | FSM, BKG, EVT                     | Later     | The public feed and actions are enough for a second client |

## What the catalog tells the core

- Beside `core.data`, plugins require `core.jobs` most often: 19 of them. `core.changes`, `core.conditions` and `core.states` follow with 8 each. Keep these contracts marked unstable the longest.
- 7 plugins need `core.allocations`: assignment, stock, reservations, strict numbering, effective dates, custody and network addressing. Seven private versions would mean seven chances to get the race wrong.
- `ledger.entries` is a base layer under money, stock and custody. It must stay small. Its balances use the core's stored totals (DAT-26).
- No plugin here needs a private hook. If building one shows otherwise, the boundary is wrong.

## Build order for version 1

1. Business calendars, notifications, threads and saved views. Many others use them.
2. Categories, approvals and agent runs, for the equipment inventory.
3. Drafts, for the fork test of that stage, then releases for the rental price lists.
4. Ledger entries, strict numbering, reservations, invoices and portal access, for the rental desk.
5. Rules, clocks, assignment, email and record sharing, for ticketing.

## Depends on

- FND-03, FND-04: features are plugins that provide and require capabilities.
- FND-05: plugins are trusted code in one process.
- BEH-05: rules and clocks sit outside the core.
- AUT-04: record sharing is a plugin.
- DAT-12: drafts and releases rely on layers. The core owns layer storage and publishing; the drafts plugin owns screens, policy and workflow.
- DAT-26, BEH-15, BEH-16: stored totals, durable workflows and clocks.
- IDN-11: service accounts give agents and devices their own roles.
- UCS-02: seven plugins rely on core allocation.
- UCS-08: it sets the version 1 test.

## Affects

- Foundation: capability names, extension points and plugin order.
- Behavior: the interfaces used by rules, clocks and assignment.

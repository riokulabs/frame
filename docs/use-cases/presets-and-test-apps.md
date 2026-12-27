# Application presets and test applications

**The framework is tested with two other examples now,** invoicing and tent rental ([ADR 14](../decisions/adr/0014-two-example-products-then-real-apps.md)). This page keeps the three applications of the earlier plan, an equipment inventory, a rental desk and ticketing, for the cases that are worth testing.

## Presets

An application states only what it uses directly. The resolver adds the rest. Drivers such as storage and sign-in are not listed.

| Application                                | Direct plugins                                                                                                                                                           | Added by dependency                                                         | Version 1 only |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- | -------------- |
| **Equipment inventory (test application)** | `content.taxonomy`, `comm.threads`, `comm.notify`, `view.saved`, `core.holds`, `agent.runs`                                                                              | None                                                                        | Yes            |
| **Rental desk (test application)**         | `time.reservations`, `money.invoices`, `ledger.entries`, `access.portal`, `content.releases`, `comm.notify`, `view.saved`                                                | `core.calendar`, `number.strict`, `content.drafts`                          | Yes            |
| **Ticketing (test application)**           | `comm.threads`, `comm.email`, `comm.notify`, `work.rules`, `work.clocks`, `work.assignment`, `core.holds`, `access.portal`, `access.sharing`, `view.saved`, `agent.runs` | `core.calendar`                                                             | Yes            |
| **Infrastructure inventory, full size**    | `sync.sources`, `asset.custody`, `asset.network`, `content.taxonomy`, `comm.threads`, `view.saved`, `metrics.bridge`                                                     | `sync.engine`, `ledger.entries`                                             | No, 5 later    |
| **Game and mod community**                 | `comm.moderation`, `comm.reputation`, `comm.notify`, `ledger.entries`, `content.releases`, `device.registry`, `access.portal`, `sync.sources`                            | `core.holds`, `comm.threads`, `work.rules`, `content.drafts`, `sync.engine` | No, 5 later    |
| **Agent back office**                      | `agent.runs`, `agent.memory`, `agent.assist`, `core.holds`, `work.assignment`, `work.rules`, `comm.threads`, `comm.chat`, `access.sharing`, `view.saved`                 | None                                                                        | No, 3 later    |
| **Compliance and evidence**                | `trust.evidence`, `trust.hold`, `doc.render`, `doc.accept`, `core.holds`, `work.tasks`, `comm.threads`, `comm.notify`, `access.portal`                                   | None                                                                        | No, 5 later    |

| Application                            | Its own collections                                                            | Left out                                                         | Rule                                                             |
| -------------------------------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------- | ---------------------------------------------------------------- |
| Equipment inventory (test application) | Locations, devices, services, networks, addresses, links, sources              | Network discovery, metrics and pushing device configuration      | A desired value and a discovered value are separate fields       |
| Rental desk (test application)         | Items, rates, locations, bookings, booking lines, customers, condition reports | Payments, documents and offline scanning until the plugins exist | Items arrive through the framework import, matched by outside ID |
| Ticketing (test application)           | Tickets, teams, customers, saved replies                                       | Chat, presence and dashboards                                    | Messages are never edited, and a merge keeps all of them         |
| Infrastructure inventory, full size    | Sites, racks, devices, interfaces, cables, services                            | Raw metrics and device configuration pushes                      | Grows from the equipment inventory                               |
| Game and mod community                 | Players, servers, mods, versions, bans, seasons                                | Match state, movement, matchmaking and anti-cheat                | Servers write at joins, saves and match ends, never per tick     |
| Agent back office                      | Goals, work items, tools, budgets, outcomes                                    | Model hosting and code sandboxes                                 | Long outputs are files; the run keeps a summary                  |
| Compliance and evidence                | Frameworks, controls, risks, vendors, audits                                   | Certification claims and scanning tools                          | A control can map to several frameworks through links with data  |

Together the three test applications use all 19 version 1 plugins.

## Coverage matrix

"Full" means the application fails without the feature. "Light" means it uses a simple form. The ratings are design judgment, not measurements.

| Feature                                                 | Equipment inventory | Rental desk | Ticketing |
| ------------------------------------------------------- | ------------------- | ----------- | --------- |
| Core: conditions and cost limits                        | Full                | Full        | Full      |
| Core: write pipeline (conflicts, dry run, held actions) | Full                | Full        | Full      |
| Core: record-owned access                               | Light               | Full        | Full      |
| Core: states                                            | Light               | Full        | Full      |
| Core: jobs and timers                                   | Full                | Full        | Full      |
| Core: change log and outbox                             | Full                | Full        | Full      |
| Core: fields, runtime fields, any-record links          | Full                | Light       | Full      |
| Core: record identity (merge, external IDs)             | Full                | -           | Full      |
| Core: layers and change sets                            | -                   | Full        | -         |
| Core: read dependencies and change signals              | -                   | Light       | Full      |
| Core: plugin lifecycle                                  | Full                | Full        | Full      |
| New: allocations (periods, quantities, holds)           | Light               | Full        | -         |
| New: append-only collections                            | -                   | Full        | Light     |
| New: exact decimals and money                           | -                   | Full        | -         |
| New: local time with a zone, periods                    | -                   | Full        | Light     |
| New: hierarchy with a stored path                       | Full                | Light       | Light     |
| New: links that carry data                              | Full                | Full        | Light     |
| New: strict numbering                                   | -                   | Full        | -         |
| Outside users at volume or self-service                 | -                   | Full        | Full      |
| Public anonymous reads                                  | -                   | Full        | Light     |
| Source-owned sync                                       | Light               | -           | Light     |
| Agent work with approval                                | Full                | Light       | Full      |
| Offline capture and replay                              | -                   | Light       | -         |

## Comparison

| Set                                                                    | Features with full use, of 23 | Main gaps                                 |
| ---------------------------------------------------------------------- | ----------------------------- | ----------------------------------------- |
| **Equipment inventory, rental desk and ticketing, the current choice** | **21**                        | Source sync, offline                      |
| Equipment inventory and rental desk                                    | 20                            | Live change signals, source sync, offline |
| CMS, ticketing and rental desk, the earlier choice                     | 21                            | Source sync, offline                      |

Ticketing adds live change signals, and it is the best real test of many people editing the same record. The rental desk has a public catalog and scheduled price lists, so that public reads and layers are tested too.

Ticketing is built last, because it needs five plugins that no other test application uses. Contract tests cover source sync, and offline work stays outside version 1.

## Equipment inventory scope

It records the devices, services and network of one small site. It has at most eight collections.

- A scheduled job reads one outside system and updates the records it owns.
- Services link to the devices they run on, and devices sit in a location tree.
- An agent proposes changes through MCP, and risky ones wait for approval.
- Every change stays in the record history.

**Exit tests**

1. Running the same sync twice changes nothing the second time.
2. Two requests for the next free address never get the same one.
3. A discovered value never overwrites a desired value, and each difference is listed.
4. For any device, one query lists every service that depends on it.
5. An agent change that needs approval has no effect until a person approves it.

## Rental desk scope

It lends equipment and rooms, and is deliberately small.

- At most eight collections, with a small public catalog that needs no sign-in. Seasonal price lists are prepared as drafts and published together.
- Customers sign up, see availability, place a hold and confirm.
- Staff hand items out, take them back and record condition.
- Late returns create a fee as a ledger entry and an invoice.
- Items sit in a location tree and arrive by import.

**Exit tests**

1. One thousand competing requests for one item leave no overlap and no lost confirmation, on both engines and supported Galera.
2. An expired hold frees the slot even while workers are stopped.
3. A one-day booking across a clock change starts and ends at the right local times.
4. Balances rebuilt from ledger entries equal the shown balances.
5. A customer cannot learn who holds an item.

Allocation, ledger and decimal tests run in the stage Data, before the application exists. The application then tests usability, not basic safety.

## Ticketing scope

It takes requests by email or form and sees them through to an answer. It has at most eight collections, and leaves out chat, presence and dashboards.

- Requesters see only their own tickets, and staff see those of their team.
- Rules sort and assign new tickets, and clocks pause while the requester is asked something.
- Duplicate tickets can be merged.
- An agent drafts replies, and sending one waits for approval.

**Exit tests**

1. Fifty people edit the same tickets at once, and no change is silently lost.
2. An open ticket list updates after a change, and never shows a ticket the viewer may not see.
3. The same email delivered twice creates one message.
4. A paused clock resumes with the right time left after a restart.
5. Links and messages survive a merge.

## Depends on

- FND-03, FND-04: presets are lists of capabilities.
- UCS-01: it says what the framework is tested with.
- UCS-02, UCS-03, UCS-04: the rental desk tests these.
- UCS-08: version 1 plugins follow from these presets.
- DAT-15: exit test 1 covers only supported Galera setups.
- AIN-02: the equipment inventory and ticketing test approval for agents.

## Affects

- Developer experience: each preset becomes a starter template.
- Plugins: presets are the clearest examples for plugin authors.

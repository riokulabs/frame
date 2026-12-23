# What the use cases require from the framework

The core gains three additions: safe allocation, append-only collections and exact decimals with money. Most other needs are already covered or belong in plugins.

## Core requirements

Codes are explained on the use case overview.

| Need                                             | Used by                 | Covered by                                    | What this page adds                                              |
| ------------------------------------------------ | ----------------------- | --------------------------------------------- | ---------------------------------------------------------------- |
| Allocate a period, quantity or unique value once | BKG MKT FSM EVT ERP INF | Version checks and an atomic claim            | A check across several records (UCS-02)                          |
| Append-only collections                          | ERP MKT GAM AGT GRC LMS | Commit records only                           | A collection mode and correction rule (UCS-03)                   |
| Exact decimals and money                         | ERP BKG MKT EVT CAS AGT | The field catalog (DAT-16)                    | The rules for both types (UCS-04)                                |
| Hierarchies                                      | INF PIM LMS ERP COM     | Self-relations declared as a tree             | The core stores the ancestor path; ordering screens are a plugin |
| Links that carry data                            | LMS CRM INF MKT GRC     | Relations                                     | A short way to query through the link collection                 |
| Links to any record type                         | GRC CRM AGT INF TKT     | The record registry (DAT-17)                  | A declared list of allowed targets                               |
| Local time and periods                           | BKG FSM EVT LMS ERP     | Four time types (DAT-39)                      | A period value and overlap conditions                            |
| Repeat-safe requests                             | FSM MKT GAM AGT         | Request keys (CON-07)                         | A life of up to 30 days, declared by the action                  |
| Outside people at volume                         | COM BKG EVT CAS LMS     | Realms (IDN-01)                               | Self-registration limits and fast member tables                  |
| Source-owned records                             | IDP INF PIM CRM         | Field mapping in two-way sync (CON-14)        | An owner mark that blocks local edits                            |
| Separation of duties                             | GRC CAS ERP AGT         | An action can demand a second person (AUT-13) | Nothing                                                          |
| New field types and operators                    | INF FSM ERP IOT         | Extension points                              | SQL and memory forms, checked by one test suite                  |

## Allocation

Two bookings can overlap without sharing a key, so a record version cannot catch the conflict. Neither can a check followed by an insert.

**Behavior**

1. The action names a resource and a period, quantity or value.
2. The core first updates a guard row for that resource. This makes competing requests wait or conflict.
3. It then checks current rows with a current read, never an older snapshot, and writes the allocation.
4. A conflict returns one error without revealing who holds the slot.

| Rule                 | Default                                                                      |
| -------------------- | ---------------------------------------------------------------------------- |
| Period form          | Start included, end excluded, stored as instants                             |
| Buffers              | Stored in the blocked period, apart from the visible period                  |
| Holds                | 10 minutes, at most 60                                                       |
| Expired hold         | Ignored by the next check, even if its timer has not run                     |
| Resources per action | At most 20, locked in ID order                                               |
| Quantity pools       | One conditional change, such as add 1 only while below the cap               |
| Repeats              | Each occurrence is its own allocation, with a declared all-or-partial result |

**Why a guard row.** Checking first and then inserting can book twice when two requests overlap. A guard row makes them wait or conflict, and it gives one behavior on both engines. The race test must still run on MariaDB 11.8 and on Galera (Q-UCS-2).

The cost is that one resource handles one allocation at a time. Split a very busy pool into several smaller pools.

## Append-only collections

- The compiler creates no update, delete or restore action.
- A correction is a new record that names the one it reverses.
- Erasure of personal data stays possible as a separate, audited operation.
- Balances are stored totals that a job can recount (DAT-26). They are never the only copy.
- A limit such as "not below zero" uses an allocation pool, not the stored total.

## Decimals and money

- A decimal declares its total digits and scale. JSON carries it as a string, because JavaScript numbers lose precision.
- Money is an amount and a currency code in two columns. The amount may have more digits than the currency shows, for unit prices.
- Sums group by currency. The core never converts.
- Rounding is named by the action. Tax and exchange rates are plugins.

## Plugin requirements

| Need                       | Used by         | Plugin duty                                                               |
| -------------------------- | --------------- | ------------------------------------------------------------------------- |
| Numbers without gaps       | ERP BKG CAS EVT | Assign at issue, using one guard row per series. Normal numbers keep gaps |
| Long processes             | MKT LMS IDP CAS | Durable workflows with declared undo steps (BEH-15)                       |
| Offline work               | FSM EVT BKG ERP | Local store, replay and conflict screens (UCS-07)                         |
| Places                     | FSM IOT MKT     | Two decimals and a box filter first; distance later                       |
| Documents                  | BKG ERP CAS GRC | Render in a worker, then keep the file and its hash                       |
| Units                      | ERP PIM IOT     | Store one base unit and the entered unit                                  |
| Values per channel         | PIM MKT         | Child records keyed by channel, not another layer axis                    |
| Customer-made record types | CRM PIM         | One declared collection with a type field (UCS-09)                        |

## Anti-requirements

The core must not gain these, even if one plugin asks:

- raw time-series storage (UCS-06), from IOT and INF
- a global transaction lock or serializable mode, from ERP and MKT
- queries across workspaces, from MKT and COM (UCS-05)
- production schema changes, from CRM and PIM (DAT-03)
- card, bank or tax logic, from MKT, BKG and EVT
- route, timetable or seating optimization, from FSM and EVT
- live document merging, from CMS and LMS

## Depends on

- DAT-06: allocation adds to record versions; it does not replace them.
- DAT-07: allocation conflicts use the same retry rule.
- DAT-11: periods, paths and decimals must behave alike in SQL and memory.
- DAT-12: channels stay out of the layer axes.
- DAT-13: append-only data still has a commit record.
- DAT-15: it defines which Galera setups are supported.
- TEN-02: guard rows and allocations carry the workspace in every key.
- IDN-01: outside people come from a shared or separate realm.
- AUT-13: it carries the separation of duties.
- DAT-16, DAT-17, DAT-26, DAT-39: field types, record registry, stored totals and time types.
- CON-07: request keys make repeats safe.

## Affects

- Data: collection modes, periods and guard rows.
- Behavior: the allocation step and hold timers.
- Connectivity: request keys, client-made IDs and the conflict error.
- Developer experience: race tests join the conformance suite.

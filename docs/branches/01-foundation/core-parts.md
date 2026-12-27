# Core parts

We propose 12 parts for the core. This is still a proposal.

| Core part                            | What it must do                                                                                                                                        | Branch        | Needed by         |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------- | ----------------- |
| Conditions and cost limits           | One rule format that runs in SQL and memory, with size limits                                                                                          | Data          | Both              |
| Write pipeline                       | Version checks, separate add and remove operations, causes, dry runs and held actions                                                                  | Behavior      | Both              |
| Record-owned access                  | Access rules follow the record on every query path                                                                                                     | Authorization | Both              |
| States                               | Fixed categories, guards, effects, locking and archiving                                                                                               | Behavior      | Both              |
| Jobs and timers                      | Durable work, batches, run history and workspace budgets                                                                                               | Behavior      | Both              |
| Change log and outbox                | One commit record that feeds audit, events and replay                                                                                                  | Data          | Both              |
| Fields and relations                 | Runtime fields, typed indexes, link rules, declared trees, append-only collections, exact decimals and money, and write-only secrets                   | Data          | Both              |
| Record identity                      | Redirects after a merge and IDs from other systems                                                                                                     | Data          | Ticketing         |
| Layers and change sets               | Storage, planning and publishing for drafts, releases and previews. The core gets the places for them, and plugins bring them after version 1 (EVO-15) | Data          | CMS               |
| Read dependencies and change signals | What each read depended on, for caches and live updates                                                                                                | Data          | Mostly CMS        |
| Plugin lifecycle                     | Ownership, upgrades and removal                                                                                                                        | Foundation    | Mostly CMS        |
| Allocation                           | Books a period, quantity or unique value once, through a guard row (UCS-02, needs a prototype)                                                         | Behavior      | Rental and others |

## Interfaces only

The core defines these, and a driver or plugin supplies them:

- Business calendar arithmetic
- Notification transport
- Rate-limit storage
- Record numbering
- Webhook sending
- Encryption key storage

## First-party plugins

| Plugin                                         | Built from                               |
| ---------------------------------------------- | ---------------------------------------- |
| Automation rules                               | Events, conditions, actions and timers   |
| Service targets and pausable clocks            | States, timers and the change log        |
| Assignment and routing                         | An atomic claim, conditions and timers   |
| Draft and release screens, policy and workflow | Layers, change sets and batches          |
| Approvals and held actions                     | States and the write pipeline            |
| Threads and comments                           | Relations and append-only collections    |
| Email and chat connectors                      | Secrets, jobs and record identity        |
| Two-way sync                                   | Record identity, the change log and jobs |
| Presence                                       | Change signals and a shared driver       |
| Reporting                                      | The change log and typed indexes         |

## Trees

The core stores an ancestor path only for a self-relation that declares itself a tree. Conditions can then test ancestors. Ordinary self-relations pay nothing. Ordering screens, menus and drag-and-drop are a plugin.

## Still open

- **Pausable clocks.** A prototype should show that a plugin can own them without private access to the core.
- **Runtime fields.** This design is not yet proven at scale, so it needs a prototype before it is promised.

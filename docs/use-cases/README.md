# Use cases beyond CMS and ticketing

Sixteen other uses were tested against the plan. Seven fit well, eight are possible once named plugins exist, and one fits only in part. The shared missing pieces were allocation, append-only data and exact money, which are now planned for the core, and offline capture.

## How to read this page

- **Good**: the core parts plus version 1 plugins are enough. **Possible**: needs later plugins or an unproven core feature. **Partial**: only one side of the use belongs here.
- Evidence: **D** means official product pages were opened for this page. For most products that was one page. **E** and **G** mean general product knowledge, not checked here.
- Volumes are planning assumptions for one large workspace, not measurements.

## Fit

| Code | Use case                       | Studied                  | Evidence | Fit      | Reason                                                                                                                           |
| ---- | ------------------------------ | ------------------------ | -------- | -------- | -------------------------------------------------------------------------------------------------------------------------------- |
| CRM  | CRM                            | Twenty                   | D        | Possible | Accounts, merges and email fit. Customers expect to create their own record types, which production schema rules forbid (DAT-03) |
| ERP  | ERP and inventory              | ERPNext                  | D        | Possible | Orders and stock fit. Full accounting needs years of domain work and country rules                                               |
| FSM  | Field service                  | Odoo Field Service       | G        | Possible | Jobs, parts and visits fit. Work without a signal needs the offline kit                                                          |
| BKG  | Booking and rental             | Cal.com                  | D        | Good     | Small records and clear states. Needs safe allocation, which is planned for the core (UCS-02)                                    |
| MKT  | Marketplace                    | Medusa                   | D        | Possible | Catalog and orders fit. Payments, tax and flash sales are the hard parts                                                         |
| COM  | Membership and community       | Discourse                | D        | Possible | Threads and roles fit. Large public sites need tuned feeds and moderation                                                        |
| LMS  | Learning management            | Moodle                   | G        | Possible | Courses, enrollment and grades fit. Course-package players do not belong here                                                    |
| INF  | Infrastructure inventory       | NetBox, Snipe-IT, GLPI   | D, E     | Good     | Mostly relations and history, at modest volume                                                                                   |
| GAM  | Game and mod community backend | Nakama                   | G        | Partial  | Accounts, mods, bans and seasons fit. Live match state does not                                                                  |
| IDP  | Internal developer portal      | Backstage                | D        | Good     | Records come from other systems; the portal joins them                                                                           |
| AGT  | Agent back office              | No mature product chosen | G        | Good     | It tests actions, approvals and audit directly (AIN-02)                                                                          |
| IOT  | Device fleet records           | ThingsBoard              | G        | Possible | Device records and commands fit. Raw readings do not                                                                             |
| CAS  | Grants and case management     | CiviCRM                  | G        | Good     | States, forms, deadlines and sharing are the main needs                                                                          |
| GRC  | Compliance and evidence        | CISO Assistant           | G        | Good     | Linked records, review dates and strong history                                                                                  |
| PIM  | Product information            | Akeneo                   | G        | Possible | Drafts and locales fit. Attribute sets depend on runtime fields (DAT-14)                                                         |
| EVT  | Event management               | pretix                   | G        | Good     | Forms, quotas and check-in fit. Very large sales openings need a waiting room                                                    |

Knowledge bases and project tools were also considered. They add little: one is a CMS with threads, the other a ticketing system with dates.

## Data and load

| Code | Volume           | Writes                        | Relations                      | Money                  | Time                     |
| ---- | ---------------- | ----------------------------- | ------------------------------ | ---------------------- | ------------------------ |
| CRM  | 1M contacts      | Steady edits and imports      | Contact roles, merges          | Deal values            | Follow-up dates          |
| ERP  | 10M ledger lines | Bursts at period end          | Orders, lots, account trees    | Exact, many currencies | Posting periods          |
| FSM  | 500K visits      | Bursts when devices reconnect | Site, asset, visit, parts      | Quotes and parts       | Local visit windows      |
| BKG  | 1M bookings      | Contention for one slot       | Resource, booking, customer    | Deposits and fees      | Periods, buffers, notice |
| MKT  | 5M orders        | Hot items                     | Seller, item, order, stock     | Exact, split by seller | Price dates, holds       |
| COM  | 20M posts        | Many small inserts            | Topic, post, member, badge     | Dues                   | Renewals                 |
| LMS  | 20M attempts     | Peaks at deadlines            | Enrollment with role and dates | Course fees            | Due dates by learner     |
| INF  | 2M objects       | Bulk refresh                  | Deep and mixed                 | Purchase value         | Warranty dates           |
| GAM  | 10M players      | Joins, saves, match ends      | Player, item, season           | Virtual balances       | Seasons, ban expiry      |
| IDP  | 200K entities    | Mostly refresh                | Graph from other systems       | None                   | Run history              |
| AGT  | 5M steps         | Append while running          | Goal, run, step, approval      | Model cost             | Deadlines, retries       |
| IOT  | 100K devices     | Latest state only             | Site, device, firmware         | None                   | Heartbeats               |
| CAS  | 300K cases       | Peaks at deadlines            | Applicant, case, award         | Awards and payments    | Legal deadlines          |
| GRC  | 200K records     | Low                           | Control, evidence, risk        | Little                 | Review cycles            |
| PIM  | 2M products      | Mass edits                    | Families, variants, channels   | Prices often elsewhere | Release dates            |
| EVT  | 1M attendees     | Sharp sales peaks             | Event, quota, order, seat      | Exact                  | Local start times        |

## People, files and connections

| Code | Live            | Offline          | Files              | Outside users | Workflow            | Reporting        | Integrations              |
| ---- | --------------- | ---------------- | ------------------ | ------------- | ------------------- | ---------------- | ------------------------- |
| CRM  | Low             | Useful on phones | Emails, contracts  | Few           | Deal stages         | Pipeline         | Mail, calendar, telephony |
| ERP  | Low             | Warehouse scans  | Invoices           | Suppliers     | Order approval      | Heavy            | Banks, tax, shops         |
| FSM  | Dispatch board  | Essential        | Photos, signatures | Customers     | Visit steps         | Visit times      | Maps, parts, ERP          |
| BKG  | Availability    | Desk scans       | Agreements         | Many          | Hold to return      | Use of items     | Calendars, payments       |
| MKT  | Stock and price | No               | Images             | Many          | Order and refund    | Sales            | Payments, carriers        |
| COM  | New posts       | No               | Images             | Nearly all    | Moderation          | Activity         | Sign-in, mail             |
| LMS  | Little          | Useful           | Coursework         | Learners      | Grading             | Progress         | Meetings, school data     |
| INF  | Little          | Site visits      | Diagrams           | Few           | Change approval     | Capacity         | Discovery, monitoring     |
| GAM  | Server status   | No               | Mod files          | Nearly all    | Mod review, appeals | Activity         | Game servers, chat        |
| IDP  | Run status      | No               | Documents          | None          | Provisioning        | Scorecards       | Git, CI, cloud            |
| AGT  | Run progress    | No               | Inputs, outputs    | Few           | Approval            | Cost and quality | Models, tools             |
| IOT  | Device status   | Device side      | Firmware           | Installers    | Rollout             | Fleet health     | Device brokers            |
| CAS  | Little          | Interviews       | Applications       | Applicants    | Core of the app     | Outcomes         | Forms, payments           |
| GRC  | Little          | No               | Evidence           | Auditors      | Review and sign     | Coverage         | Scanners, HR, cloud       |
| PIM  | Little          | No               | Media              | Suppliers     | Enrichment          | Completeness     | Shops, ERP                |
| EVT  | Seats left      | Door check-in    | Tickets            | Many          | Order, refund       | Sales            | Payments, printing        |

## What the opened documentation shows

- **Booking is mostly rules around a slot.** Buffers, notice, booking windows, seat counts and limits per period all appear as [event type settings in Cal.com](https://cal.com/docs/api-reference/v2/event-types/create-an-event-type). Those rules belong in a plugin. Only the final conflict check belongs in the core.
- **Stock on hand and stock promised are separate numbers.** Placing an order raises [Medusa's reserved count](https://docs.medusajs.com/resources/commerce-modules/inventory/reservations-lifecycle), and the physical count drops only at fulfillment.
- **Some trees follow from values.** Address order alone decides nesting for [prefixes in NetBox](https://netboxlabs.com/docs/netbox/features/ipam/), and each routing scope chooses whether duplicates are allowed.
- **Every imported record needs one owner.** Two sources cannot emit the same entity in the [Backstage catalog](https://backstage.io/docs/features/software-catalog/life-of-an-entity/). By default it removes records that no source mentions any more.
- **Accounting rows are never edited.** Cancelling a document in [ERPNext](https://docs.frappe.io/erpnext/immutable-ledger-in-erpnext) posts opposite rows and keeps the originals. A permitted backdated stock entry starts a job that recalculates later values. This supports append-only data with totals that can be rebuilt.
- **CRM users shape their own model.** [Twenty](https://docs.twenty.com/user-guide/data-model/how-tos/data-model-faq) sets no plan limit on custom objects, builds many-to-many links through a junction object, and lets one note belong to several kinds of record. Our links with data and any-record links match this. Our production schema rule does not, so CRM is only a possible fit.
- **Custody needs any-record links.** [Snipe-IT](https://snipe-it.readme.io/docs/overview) checks assets out to a person, a place or another asset.
- **Open communities start people with little access.** [Discourse](https://blog.discourse.org/2018/06/understanding-discourse-trust-levels/) limits what a new account can post and raises most trust levels automatically. Portal access therefore needs early limits and earned roles.

## Poor fits

| Workload                               | Why                                                                           | What to do                                                                 |
| -------------------------------------- | ----------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| High-rate telemetry                    | Each write carries a version, access check and commit record                  | Keep readings in a time-series store; keep latest state and summaries here |
| Core banking or trading ledgers        | They need proof across many accounts at once, beyond our write rules (DAT-07) | Use a dedicated ledger and store its references                            |
| Live global games                      | Ticks and world state need memory and regional servers                        | Keep accounts, results and moderation here                                 |
| Large analytics                        | Wide scans harm normal traffic                                                | Export the change feed                                                     |
| Search across many tenants             | A workspace is the boundary (TEN-01)                                          | Make the whole marketplace one workspace, or publish copies                |
| Text editing by several people at once | Outside version 1                                                             | Use a specialist service through a plugin                                  |
| Card storage                           | Large security duty and no benefit                                            | Use hosted payment pages                                                   |

## Depends on

- TEN-01: it decides that one marketplace or community is one workspace.
- DAT-03: it prevents customers from creating record types in production.
- DAT-07: transaction rules set the limit for ledger workloads.
- DAT-14: CRM and product catalogs need runtime fields to work at scale.
- AIN-02: the agent back office relies on approval and dry runs.
- UCS-02, UCS-03, UCS-04: the fit ratings assume that all three work as planned.

## Affects

- Root: purpose text can name these uses without making them products.
- Data, Behavior and Identity: the requirements page turns these needs into rules.

## Detail pages

- Requirements from use cases: what the core must add, how allocation works and what stays out
- Plugin catalog: 50 plugins, their dependencies and which belong in version 1
- Presets and test apps: plugin sets for six applications and why a rental desk joins the tests

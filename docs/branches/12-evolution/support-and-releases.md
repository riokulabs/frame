# Support, platforms and releases

One policy covers every version, with no separate long-term line. Minimum platforms move only with a framework major.

## Minimum platforms

Proposed for version 1 (EVO-09). Each has at least a year of community support left.

| Platform   | Minimum | Tested                     | Upstream support of the minimum ends                                                     |
| ---------- | ------- | -------------------------- | ---------------------------------------------------------------------------------------- |
| Node.js    | 26      | 26, then 27 once it is LTS | [April 2029](https://nodejs.org/blog/announcements/evolving-the-nodejs-release-schedule) |
| PostgreSQL | 16      | 16, 17, 18, 19             | [November 9, 2028](https://www.postgresql.org/support/versioning/)                       |
| MariaDB    | 11.8    | 11.8, 12.3                 | [June 4, 2028](https://mariadb.org/about/)                                               |

- **PostgreSQL 15** [ends on November 11, 2027](https://www.postgresql.org/support/versioning/), less than a year away. PostgreSQL 14 ended in November 2026.
- **MariaDB 12.3 is recommended for new installs.** It is supported [until June 12, 2029](https://mariadb.org/about/), a year longer than 11.8.
- **MariaDB 11.4 is not supported**, although its listed date is later than that of 11.8. Starting at 11.8 makes vector search available on both engines, as an optional capability.
- **The date for 11.8 is close.** If version 1 ships after June 2027, the rule below moves the minimum to 12.3. MariaDB plans [two more years of critical and security fixes as source code only](https://mariadb.org/about/), but we do not count them.
- **MariaDB rolling releases** (13.x) are not supported. They get a non-blocking test run.

## Rolling rule

At each framework major:

1. The minimum has at least 12 months of community support left. It may be higher than the oldest such version when a needed feature requires it.
2. Every newer LTS or major that upstream still supports is also supported.
3. A new upstream version is added in a minor release after the full suite passes.
4. A minimum never rises in a minor release. If upstream ends support first, we stop testing that version and say so.

From version 27, Node.js [ships one major each April, and every one becomes LTS in October](https://nodejs.org/blog/announcements/evolving-the-nodejs-release-schedule). Each has 36 months of support in total. The project asks library authors to test Alpha releases early. We run the next Node.js version weekly without blocking.

## Support period

The recommendation is full fixes until the next major, and for at least 12 months, then 12 months of security and data-loss fixes (EVO-11). At most two majors are then supported at once.

| Time            | Version 1              | Version 2              |
| --------------- | ---------------------- | ---------------------- |
| Months 0 to 12  | All fixes              | Not released           |
| Months 12 to 24 | Security and data loss | All fixes              |
| After month 24  | Ended                  | Security and data loss |

The table assumes version 2 ships at month 12. If it ships later, version 1 keeps full fixes until then. Before 1.0, the next release is the fix. Fixes go to the newest minor of a supported major, not to every minor.

The support length is confirmed before version 1.

## Test matrix

| When                     | What runs                                                                    |
| ------------------------ | ---------------------------------------------------------------------------- |
| Every pull request       | Oldest and newest of each database, minimum Node.js                          |
| Every night              | All supported databases, all supported Node.js versions, three-node Galera   |
| Every week, not blocking | Next Node.js, MariaDB rolling, newest dependency versions                    |
| Before each release      | Upgrade rehearsal, the three test applications (UCS-01), performance budgets |

Testing the ends of the range on each change is also what [Backstage does for PostgreSQL](https://backstage.io/docs/overview/versioning-policy/).

Plugins get a ready CI template. It runs the plugin against the lowest and highest contract version in its range, on both engines. The result is published with the package. A declared range that was not tested is shown as untested.

## Experiments

- An experimental feature is imported from `/experimental`, and its contract is 0.x (EVO-10). A whole package that is an experiment has the version of all others (EVO-03), so it says so in its manifest and in the first sentence on npm.
- The application must list it by name in `experimental`. Without that, it does not start. A plugin that uses one cannot enable it for the application.
- It may change in any minor release, with an upgrade entry. Data it stores must still be migrated or exportable.
- It has an expiry version. By then it becomes stable or is removed. It cannot stay experimental forever.

VS Code is stricter: [proposed APIs work only in its Insiders build](https://code.visualstudio.com/api/advanced-topics/using-proposed-api), and extensions that use them should not be published. Self-hosted users have one build, so an explicit list is the practical equivalent.

## Release process

1. Changes merge to one main branch with a change entry, a surface report and, if needed, an upgrade entry.
2. There are five kinds of release: finished, release candidate, beta, alpha and experimental. Each is cut from `main`, made on a branch of its own and merged back (EVO-14). A repair of something released is cut from its tag, so that nothing half-done comes along. An experimental one needs no branch: it is built each night, or from a pull request, and promises nothing.
3. Every release has all packages of ours, with the same version, also those without a change (EVO-03). So one number says what somebody runs.
4. A minor ships when ready, about every six to eight weeks. Patches ship as needed.
5. A major ships at most once every 12 months, and preferably in November, after the October Node.js promotion. It has a release candidate for at least four weeks.
6. The **upgrade rehearsal** must pass. It loads a seeded database from the previous release, upgrades it under traffic, compares every record and then rolls the code back before the contract step. It also imports a workspace archive from the previous major.
7. Packages are published by CI, not from a laptop. Notes list upgrade entries first.

Within a major, skipping minors is supported. Between majors, the path is latest minor, then next major. Majors cannot be skipped.

## Depends on

- DAT-01: limits the matrix to two engines.
- FND-01: fixes Node.js as the runtime.
- EVO-03: gives one version to support.
- EVO-14: says which kinds of release there are.
- EVO-04: makes a yearly major tolerable.
- UCS-01: supplies the test applications.

## Affects

- Operations: supported versions, images and upgrade rehearsals.
- Data: features may assume PostgreSQL 16 and MariaDB 11.8.
- Trust: security fixes cover two majors.

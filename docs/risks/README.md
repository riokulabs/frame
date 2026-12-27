# Risks

The plan has 109 known risks, and each has a response. These ten deserve attention, because they are either likely and serious or remain partly unsolved. The full list is in the Risk register.

| Risk                                                                              | What we do                                                                                                                                                    | What remains                                           |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| **Scope.** A framework, two databases and everything that an app needs to go live | The core first, and each step ends on a test. Drafts, content in several languages and the admin come after version 1. Two example products in place of three | Still the largest risk                                 |
| **Maintenance.** Security and support work take time                              | Clear limits on support before version 1                                                                                                                      | Few people can act at the start                        |
| **Contracts fit only their first plugin**                                         | Contracts stay unstable until two providers and two users exist, one of them a deliberate fork                                                                | A second provider may still be too similar             |
| **Plugins lag behind a new major version**                                        | Bridge releases, automatic code updates, and forks that take over data in place                                                                               | Abandoned plugins need someone to fork them            |
| **A trusted plugin is hijacked**                                                  | Locked versions, a seven-day delay, no install scripts, signed releases                                                                                       | Plugin code has full access until a sandbox exists     |
| **A hostile record tricks an agent**                                              | Limits on what agents can send, read and change. Approval for risky actions                                                                                   | Data the owner can read may leak through another tool  |
| **People approve without reading**                                                | Real plans, grouped requests and a cap on waiting items                                                                                                       | Cannot be prevented by design                          |
| **Isolation between user systems**                                                | A required guard, a permanent test and a tested fallback provider                                                                                             | A future release may change behavior                   |
| **Background work runs twice**                                                    | Stable job IDs, and a test kit that kills and repeats every handler                                                                                           | Outside services without such keys can still act twice |
| **MariaDB and Galera behave differently under load**                              | Tests on both, one claiming node, and our own guard for scarce things                                                                                         | Most results so far come from one server, not Galera   |

## Patterns behind the full list

- **Trust in plugins** causes the most security risk. We accept this in version 1 and keep plugin interfaces ready for a sandbox.
- **Two databases** cause the most testing work. The shared test suite is what makes the promise believable.
- **Agents and automation** are limited by access, budgets and approval, not by hoping that they behave.
- **Numbers are proposals.** Limits, budgets and recovery targets have not been measured on real workloads.

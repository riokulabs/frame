# Shared rules

These six rules apply to every branch, so none of them is a branch of its own.

| Rule                    | What every branch must answer                                    |
| ----------------------- | ---------------------------------------------------------------- |
| Limits and fairness     | What stops one workspace, rule or query from using too much?     |
| Consistency and failure | What is guaranteed when a process, job or outside service fails? |
| Time and language       | How are time zones, locales and translation handled?             |
| Performance             | What is the budget, and how is it measured?                      |
| Text from outside       | What may an error, a report or a log repeat?                     |
| Reserved names          | Which names can nobody choose?                                   |

## Direction so far

- Queries, automation, jobs and AI use have limits for each workspace. The job share applies only while other workspaces wait.
- Background work can run more than once, so it must be safe to repeat.
- Actions have no outside effects until their data is saved.
- Performance budgets are tested automatically.

## Detail pages

- Limits and fairness: every limit, its default and what the caller sees
- Failure guarantees: what survives each kind of failure, and how errors behave
- Performance budgets: the targets and how CI measures them
- [Text from outside, and reserved names](./outside-text-and-names.md)

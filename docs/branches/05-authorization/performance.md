# Authorization performance

Access is decided when a query is planned, not by walking the results afterwards. The query selects only allowed fields and relations, so there is normally nothing to remove.

1. **Plan.** Schema, policy, action and query shape compile into SQL plus a projection function.
2. **Cache.** The plan is reused for the same role set and policy version. An unconditional grant removes the need for conditions on that permission, for the fields it covers. User values such as team IDs are parameters, never part of the plan.
3. **Query.** SQL filters the records. Each distinct field condition returns one true or false flag per record.
4. **Project.** One generated function copies allowed fields into the response and uses those flags to drop conditional fields.

The projection is an allow-list. A field missed by the planner is therefore absent from the response, not leaked.

## Why this is a rule

Walking every key of every returned record costs time that grows with the response. A projection compiled once per plan avoids that walk.

## Keeping it flexible

| Tier        | What it supports                                      | Cost                                                       |
| ----------- | ----------------------------------------------------- | ---------------------------------------------------------- |
| Static      | Roles, field lists and relation access                | Decided once per plan                                      |
| Conditional | Any condition that compiles to SQL                    | A filter or flag in the query                              |
| Custom code | Rules that cannot be SQL, such as an external service | Runs in batches, must be declared, and is reported as slow |

Custom code can remove access but never grant it. It receives a whole page of records at once. Lists that use it cannot return an exact total.

## Guardrails

- Input goes through one compiled validator. Unknown and forbidden fields are refused with an error that names them, and never silently removed ([S-025.3](../../specs/S-025-one-rule-for-every-way-to-a-record.md), [S-043.3](../../specs/S-043-let-another-program-work-with-the-app.md)).
- Generated code uses only validated schema names, encoded as string literals.
- The plan cache has a size limit and reports its hit rate.
- CI fails if projection takes more than 25% of the time needed to serialize the same page.
- Plugins can change a plan while it is built. They cannot register a function that runs per field.
- Conditions can cross at most two relations by default, and the build warns when a condition uses an unindexed field.

## Why not use an existing engine

| Option                                  | Reason not to make it the core                                                                                                                              |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [CASL](https://github.com/stalniy/casl) | Closest match, but query planning, per-record field rules and both SQL dialects would still be ours                                                         |
| Cedar                                   | Strong policy language, but list filters would still be ours to build                                                                                       |
| OpenFGA                                 | A separate service, so lists need [ID lookups or a synced index](https://openfga.dev/docs/interacting/search-with-permissions) alongside the database query |

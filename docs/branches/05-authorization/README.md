# 5. Authorization

Authorization decides what an identity may see and do.

## Main parts

| Part                  | What it covers                           |
| --------------------- | ---------------------------------------- |
| Permissions and roles | Named operations grouped into roles      |
| Assignments           | Who holds a role, where and for how long |
| Conditions            | Rules about which records match          |
| Field rules           | Which fields can be read or changed      |
| Restrictions          | Rules that only remove access            |
| Sharing               | Access to single records                 |
| Explanation           | Why access was allowed or denied         |

## Connects to

- **Data** runs access rules inside the query.
- **Behavior** names a permission for every action.
- **Experience** hides what a person cannot do.
- **AI** limits an agent to what its owner can do.

## Direction so far

- Role-based, with optional conditions and field limits.
- Rules compile once and run in SQL. Results are never cleaned record by record.
- Plugins can extend the rules but cannot skip them.

## Detail pages

- Roles and rules: the role model, leak prevention and plugin extension points
- Performance: why access is compiled, and what it costs
- How decisions work: the exact order of checks, with examples and write rules
- Access on every data path: relations, totals, search, bulk work, exports and history
- Automation and delegation: who background work runs as, and who can hand out access
- Freshness and speed: how fast removed access stops, and how many roles scale

# States and pausable clocks

A record can have several state fields, and every move goes through one guarded transition. Clocks that pause can be a plugin, because the core has a transactional hook on record changes.

## What a state field declares

[S-020](../../specs/S-020-read-the-schema-files.md) has what a schema file can say today: states with a category and effects, and transitions with `require` and an event. Labels, guards and reasons come later.

| Part       | Rule                                                                                     |
| ---------- | ---------------------------------------------------------------------------------------- |
| State      | Stable ID, translatable label and one category                                           |
| Category   | `new`, `active`, `waiting`, `done` or `canceled`. Code tests the category, not the label |
| Effects    | Flags for `live`, `locked` and `archived`                                                |
| Transition | From, to, permission, guard, required fields and an optional reason                      |
| Entry      | Which states a new record may start in                                                   |

A state field cannot be set by an ordinary update. The only way in is the transition action, which every edge, rule and import uses. A guard is a condition (DAT-11), so the admin can show why a move is not possible. It can compare the current person with the author or with earlier approvers. An agent or token counts as its person (AUT-13).

An administrator may hold a separate `force` permission. A forced move skips guards but not access or audit, and needs a reason.

## How a state is written

States are part of the collection’s schema file, as a field of type `state` (BEH-18):

```json
{
  "id": "fld_tk_sta",
  "name": "status",
  "type": "state",
  "initial": "open",
  "states": [
    { "id": "st_open", "name": "open", "category": "active" },
    { "id": "st_done", "name": "closed", "category": "done", "effects": ["locked"] }
  ],
  "transitions": [
    { "action": "close", "from": ["open"], "to": "closed", "require": ["resolution"] },
    { "action": "reopen", "from": ["closed"], "to": "open" }
  ]
}
```

- Each transition becomes an action named after the collection, such as `ticket.close`. It has its own permission.
- The fields in `require` become input of that action. It refuses when such a field is empty in both the input and the record.
- The database, rules and saved views store the state’s ID, so a state can be renamed.
- A move that is not allowed from the present state returns 409 with `state.not_allowed`.

## Several state fields

Real records have parallel states. An article has an editorial state and a translation state. An order has payment and shipping.

[S-020](../../specs/S-020-read-the-schema-files.md) does not have the first three of these yet.

- One transition action may move several fields at once.
- Guards see the record as it was. Invariants see the final combination.
- An invariant can forbid a combination, such as `shipped` with `unpaid`.
- `locked` and `archived` apply if any field sets them. `live` applies only if every field that declares it agrees.
- A lock refuses changing and deleting the record itself. [S-049](../../specs/S-049-save-a-record-and-know-its-history.md) has the exceptions: a transition out of the locked state, and a link that is emptied because its target was deleted, or that comes back with it. Other records that point to it can still be written, such as the answer to a survey about a closed ticket. Erasing personal data must not stop at a lock.

Three small fields are easier to maintain than one field with every combination. The compiler warns above 30 states in one field.

## Changing a workflow with live records

[S-023](../../specs/S-023-plan-a-migration.md) decides what a migration accepts today. Records always follow the current definition. We do not pin each record to an old workflow, because rules, reports and screens would then need every old version.

| Change                         | Safe at once?   | Steps                                                              |
| ------------------------------ | --------------- | ------------------------------------------------------------------ |
| New label, state or transition | Yes             | Deploy                                                             |
| Stricter guard                 | Yes             | Applies to the next move. Existing records are not rechecked       |
| New invariant                  | No              | A check counts violations first                                    |
| Remove a state                 | Refused for now | Later: mark it `retired`, map its records, then remove it (BEH-10) |
| Change a category or an effect | Yes             | The plan lists it. It holds from the start of the new release      |

The plan for removing a state: a `retired` state accepts no new records but can be left. The state map names a target for each removed state. A bulk job moves the records with the cause `migration`. It does not run rules unless asked. The contract step is refused while any record still has the old state. This follows expand and contract (OPS-01).

The same map is required when a record moves to a collection or queue with another workflow. A missing entry refuses the move.

## Pausable clocks as a plugin

A clock measures time toward a target, such as "first reply in 4 working hours". Public interfaces are enough on paper. A real plugin must still prove it.

**Stored by the plugin:** record, policy version, calendar version, start, pause reasons, time used, last resume, due time and result. These rows are its own collection, so a locked ticket does not block them.

**Rules**

- A clock runs only while its set of pause reasons is empty. One flag is not enough, because two reasons can overlap.
- On pause, add the open time since the last resume to the time used, and delete the timer.
- On resume, the due time is now plus the remaining target, in calendar time. Set the timer.
- When the timer fires, the breach time is the due time, not the time the worker ran.
- A policy or calendar edit affects new clocks. Recalculating running ones is an explicit bulk action with keep, recompute or restart.

| The plugin needs                               | Public interface                                      |
| ---------------------------------------------- | ----------------------------------------------------- |
| Start, pause and stop with the ticket's change | `onChange(collection, fields)` inside the transaction |
| Old and new values                             | The diff passed to that hook (DAT-13)                 |
| Follow delete, merge and restore               | The same hook                                         |
| Move a deadline in the same transaction        | Replace a timer by name (BEH-13)                      |
| Working time                                   | `core.calendar`: `add`, `between`, `nextChange`       |
| Sort tickets by due time                       | An added, indexed field on the ticket (FND-13)        |
| Recalculate many clocks                        | Bulk operation                                        |

A hook on `ticket.close` alone would miss a bulk move, an import or another plugin's action. `onChange` sees them all. It receives batches and has the same limits as other inside hooks.

A minute-by-minute simulation suggests that the rules above are right, using only change callbacks, one timer and `add` and `between`. A real plugin must still prove it. The simulation used one UTC calendar with weekends and a holiday. It did not cover clock changes for summer time, both databases or a real plugin.

## Calendars

A calendar has a time zone, weekly hours and exceptions for part or all of a day. Each edit makes a new version. The default provider treats all time as open. The calendar plugin replaces it. A calendar with no open hours in the next 400 days is refused, since `add` would not end.

## Depends on

- BEH-01, BEH-04: transitions are actions, with fixed categories.
- DAT-05, DAT-11: stable state IDs and guard conditions.
- DAT-13, FND-12: the diff and the hook that drive clocks.
- AUT-13: separation between author and approver.
- OPS-01: expand and contract for removed states.
- BEH-13: replaceable timers.

## Affects

- DAT: default queries respect `archived`, and writes respect `locked`.
- DAT-12: `live` decides what public readers see.
- EXP: workflow editor, blocked-move reasons and clock display.
- OPS: a state map becomes a migration step.

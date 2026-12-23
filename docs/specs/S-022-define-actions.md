# S-022: Define actions

Status: accepted

## Purpose

When an operation is only code, every way in has its own rules, and nobody can say beforehand what it will do. So each change
to data is an **action** with one definition, which every way in follows.

A **definition** says what an action accepts and what it promises. The **action catalog** lists the definitions of an app and its
enabled plugins, as plain data. Actions come from three sources: a collection, a transition of a state field, and code. This
spec defines actions and checks their input. It does not run them.

The examples use `ticket`, `message` and `csat` of RFC 1 in one model (S-021), and the action `ticket.reply` of RFC 3. It has the
summary "Add a reply to a ticket", accepts `ticket`, `body` (required text) and `internal`, writes `message` and `ticket.status`, and
emits `ticket.replied`. Its risk is `low` for an internal reply and `risky` for any other.

Follows BEH-01, BEH-18, BEH-19, AIN-02, AIN-05, CON-03, CON-04, CON-16, DEV-01, FND-10, UCS-03, RFC 1, RFC 3 and RFC 6.

## Stories

### S-022.1: Get the obvious actions without writing them

As an app developer, I get the actions that follow from my schema, so that I write only what is special.

Acceptance criteria:

- Given `ticket`, when the catalog is made, then it holds `ticket.create`, `ticket.update`, `ticket.delete`, `ticket.wait`, `ticket.close` and
  `ticket.reopen`, each with a summary that is not empty
- Given `message`, which is append-only, when the catalog is made, then it holds `message.create`, and neither `message.update` nor
  `message.delete`
- Given `ticket.create`, when I look at its input, then it has every field of `ticket` except `number`, `status` and `csat_score`: a person
  cannot set a number, a state or a managed field. `subject` and `requester` are required. `priority` is not
- Given `ticket.update`, when I look at its input, then it has the same fields, none of them required, and the ticket to change
- Given `ticket.close`, when I look at its input, then it has the ticket and `resolution`, which is not required: the ticket may
  already have one
- Given a new optional field in `schema/ticket.json`, when the catalog is made again, then `ticket.create` and `ticket.update` accept it

### S-022.2: Define an action of my own

As an app developer, I can define an action once, so that every way in accepts and refuses the same.

Acceptance criteria:

- Given `ticket.reply`, when the catalog is made, then it holds that action with its summary, input, writes, events and risk
- Given a definition without a summary, input or risk, or with a key that this spec does not know, when the catalog is made,
  then it fails with `action.invalid_definition`, and the error names the action and the key
- Given the app defines `ticket.close`, or defines `ticket.reply` twice, when the catalog is made, then it fails with
  `action.duplicate_name`, and the error names both sources
- Given the app defines `invoice.send` and has no collection `invoice`, when the catalog is made, then it fails with
  `action.unknown_collection`
- Given the app defines `csat.survey.export`, or `csat` defines `ticket.rate`, when the catalog is made, then it fails with
  `action.wrong_owner`: an action belongs to a collection of its own author
- Given `csat` defines an action that its manifest does not list, or lists one that it does not define, when the catalog is made,
  then it fails with `action.manifest_mismatch`, and the error names the plugin and the action
- Given four mistakes in three definitions, when the catalog is made, then one run reports all four, each with its action and
  place
- Given any of these failures, when it ends, then there is no catalog

### S-022.3: See what an action may do

As an app developer, I can see what an action may do before it runs, so that I know what I allow when I let someone use it.

Acceptance criteria:

- Given `ticket.reply` in the catalog, when I look it up, then I see its owner, its source, what it accepts, that it writes `message` and
  `ticket.status`, that it emits `ticket.replied`, and that its risk depends on the input
- Given `ticket.reply`, when I ask for the risk of an internal reply, then the answer is `low`. For any other reply it is `risky`
- Given a risk that depends on the input, when working it out fails or gives anything but `low`, `risky` or `forbidden`, then the answer is
  `forbidden`
- Given `ticket.create`, `ticket.update` or `ticket.close`, when I look it up, then its risk is `low`. For `ticket.delete` it is `risky`
- Given an action that runs with the rights of a system role, when I look it up, then I see the name of that role. For any other
  action I see that it runs with the rights of whoever calls it
- Given `ticket.reply` says that it writes `ticket.mood`, which does not exist, when the catalog is made, then it fails with
  `action.unknown_write`, and the error names the action and `ticket.mood`
- Given an action of the app says that it writes `ticket.csat_score`, when the catalog is made, then it fails with
  `action.forbidden_write`: only `csat` may write its managed field
- Given an action of the app emits `csat.rated`, or `ticket.created`, when the catalog is made, then it fails with
  `action.invalid_event`: the first belongs to `csat`, and the framework itself emits the second
- Given the same files, or the plugins in another order, when the catalog is made again, then it is the same, value for value
- Given an action whose code writes a file when it runs, when the catalog is made, looked at or asked for a risk, then that file
  does not exist

### S-022.4: Refuse input that does not fit

As an app developer, I can rely on checked input, so that my code never sees a value that the definition does not allow.

Acceptance criteria:

- Given a ticket, a body and `internal` true, when the input of `ticket.reply` is checked, then it passes, and the values are unchanged
- Given no `internal`, when it is checked, then it passes, and `internal` is false
- Given no body, an empty body or `null` as body, when it is checked, then it is refused with `input.invalid`, and the error names `body`
- Given `"internl": true`, when it is checked, then it is refused with `input.invalid`, and the error names `internl`
- Given `priority` is `urgent` in the input of `ticket.create`, when it is checked, then it is refused with `input.invalid`, and the error
  names the field and the values it may have
- Given `status` in the input of `ticket.update`, when it is checked, then it is refused with `input.invalid`: a state changes only
  through a transition
- Given three faults in one input, when it is checked, then one answer names all three
- Given `resolution` is `null` in the input of `ticket.update`, when it is checked, then it passes: that empties the field. `null` for
  `subject` is refused

## Limits

- **An action's name** is that of its collection, a dot and a verb. A verb is written like the name of a field (S-020).
- **An event's name** is that of a collection of the same author, a dot and a word written the same way. `created`, `updated`,
  `deleted` and `restored` belong to the framework.
- **Input fields** have the types of S-020 except `number` and `state`, with the same limits, or are the ID of a record in a named
  collection. At most one of them is the **target**: the record that the action is about. It is always required, and belongs to
  the collection in the action's name.
- **An action that changes or deletes a record** also accepts the `version` or the `edit_version` that the caller has seen, never both.
- **A required text or string** cannot be empty.
- **What it writes** is a list of collections and fields. A collection stands for creating, changing and deleting its records,
  except the managed fields of another owner. A field stands for that field only. An action without such a list writes nothing,
  and one without a list of events emits none.
- No limit on the number of actions, and no speed target.
- Making the catalog needs no sign-in. Who may run an action is not decided here: its permission has the action's name.

## Both databases

No difference: nothing here reads or writes a database.

## Not included

- Running an action: permission, versions, locks, hooks, saving, history, events and repeats. So this spec does not yet refuse
  a write that an action did not declare, or a call without a version.
- Reading records.
- Which other actions an action calls, and the warning when a role can run one but not the other.
- What an action returns, and more than one version of it (BEH-08).
- The event of a transition, such as `ticket.closed`, and the content of events.
- Sign-in strength, scarce resources, many records at once, how long a repeat key is kept, and opting out of a dry run.
- Lowering or raising the risk in the configuration of the app, and comparing the stated risk with what the code does.
- Whether a named system role exists, and what it may do.
- Addresses, tools for AI agents and commands made from the catalog.

## Open questions

None.

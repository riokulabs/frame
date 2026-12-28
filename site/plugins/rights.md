# What a plugin may do

In its routes, hooks and jobs: nothing with the data of an app, until the plugin asks for it and the app says yes. **Its actions are different:** they read whatever the person who calls them may read, [without a yes](#an-action-reads-without-a-yes). A plugin asks with a role of its own, in its manifest:

```json
{
  "runsAs": {
    "role": "limits.system",
    "grants": [{ "right": "invoice.read", "fields": ["customer", "status"] }]
  }
}
```

The app answers in `app.config.json`:

```json
{ "mayUse": { "limits": ["invoice.read"] } }
```

This plugin reads two fields of invoices, and nothing else of the app. The page about [hooks](./hooks-and-jobs.md) has the rest of it.

## The role

The role is always called like the key, with `.system` behind it. No person can have it. A grant is the name of a right, or an object:

| Key      | Type                           | Default      | What it does                                                  |
| -------- | ------------------------------ | ------------ | ------------------------------------------------------------- |
| `right`  | text                           | needed       | `"invoice.read"`, or an action of the plugin                  |
| `fields` | list, or `{ "except": [ … ] }` | all fields   | Only these fields, or all but these                           |
| `where`  | condition                      | every record | Only these records, in the [long form](../data/reading.md#or) |

**A right to your own collections needs no yes, but you have to name it.** Without `board.notice.read` in its grants, the plugin does not see its own notices in a route, a hook or a job. A condition in `where` is the same for everybody: it cannot ask who calls.

**Ask for as little as you can.** Whoever enables the plugin reads this list, and sees each line that an update adds.

## Whose rights count

| Code of the plugin  | Whose rights `data` has                                                |
| ------------------- | ---------------------------------------------------------------------- |
| A route             | Those that **both** have: whoever calls it, and the role of the plugin |
| An action           | Those of whoever calls it                                              |
| Both, with `runsAs` | The role of the plugin alone                                           |
| A hook, a job       | The role of the plugin alone                                           |
| A service           | Those of the code that uses it                                         |

- **A route without `runsAs`** reads no record for somebody who may not read it themselves. That is all that this table promises.
- **What a plugin has read, it can pass on.** A job that may read all invoices can write a summary into a collection of the plugin. Whoever may read that collection then sees numbers of invoices that are hidden from them. An action can do the same with what its caller may read.
- **The right to call it** is asked of the caller alone. For an action or a route that changes something, that is its name: `allow("letters.letter.write")`. [It lets them change](#change-something-of-the-app) what they may not change otherwise.
- **A restriction of the app** holds for all of them.

## An action reads without a yes

An action has the rights of whoever calls it, and no others. The role of the plugin and `mayUse` play no part there. So if Ana may read salaries, an action of a plugin that she runs can read them too, and could write them into a notice that everybody sees. Nothing in `app.config.json` allows that, and `check` does not mention it.

- **As an author,** say in the description of your plugin what its actions read.
- **To change** something of the app, an action needs `mayWrite`, as below.
- **With `runsAs`,** an action has the role of the plugin alone, and then `mayUse` counts.

## Change something of the app

An action or a route of the plugin names in `writes` what it changes, as in an app:

```ts
route("POST /board/remarks", { action: "board.notice.remark", writes: ["board.notice", "invoice.remark"], … });
```

That needs `"mayWrite": { "board": ["invoice"] }`, and otherwise ends with `action.write_not_allowed`. **The yes is for the whole collection,** although the action names one field.

**Whoever may run it needs no right to change the invoice.** Ben may read invoices and change none. With `allow("board.notice.remark")` in his role, he changes them through the plugin, and its code decides which field, and to what. An action of the app works in the same way, but there you wrote the code. So look at what an action of a plugin writes before you give somebody the right to it.

`mayWrite` and `mayUse` are two things. The role says what the plugin may read, and `writes` what it may change. To change a record, it has to be allowed to read it too: otherwise there is no such record for it, and the answer is 404.

## Open an address

A route of a plugin is for members of the company. For anybody else, the app has to open it:

| In the plugin               | In `mayOpen` of the app                |
| --------------------------- | -------------------------------------- |
| `from: "anyone"`            | `{ "from": "anyone" }`                 |
| `runsAs: "board.system"`    | `{ "runsAs": true }`                   |
| `from: signed(…)`, `runsAs` | `{ "from": "signed", "runsAs": true }` |

Until then it is closed, and the app starts all the same. If an update opens the route further, the old yes does not fit any more, and it is closed again.

A plugin cannot say `roles` in a route, because it does not know those of the app. The secret of a signed route is one of its settings: `signed(stripe, { secret: "setting:webhookSecret" })`.

## Point to a record of the app

A collection of the plugin can have a relation to one of the app. With `"onDelete": "cascade"` or `"unlink"`, that needs no yes. With `"restrict"`, which is the default, nobody could delete an invoice any more that the plugin points to, also if a customer asks for it. So it needs `"mayHold": { "board": ["invoice"] }`.

## Hear of what happens

To follow the [events](../core/events.md) of a collection of the app, the plugin has to be allowed to read all of its records, without a condition. For an event that an action of the app names, the app says so by its name, in `mayHear`. See [follow something in the app](./hooks-and-jobs.md#follow-something-in-the-app).

## What it cannot bring

Roles for people, restrictions, attributes, and rules around routes: they say who may do what, and that is for the app alone. Neither can it change a route of the app or of another plugin.

## Errors

| `code`                     | When                                                                                           |
| -------------------------- | ---------------------------------------------------------------------------------------------- |
| `access.needs_yes`         | `mayUse` does not have the right of a grant, or `mayHear` not the event of an action           |
| `job.invalid_definition`   | It follows events of a collection of which it may not read everything                          |
| `action.write_not_allowed` | `writes` names a collection of the app, and `mayWrite` does not                                |
| `access.invalid_rule`      | A grant names a right that is not there, or `runsAs` in the code is not the role of the plugin |
| `schema.needs_yes`         | A relation with `restrict`, and `mayHold` does not have the collection                         |
| `route.closed`             | A warning: `mayOpen` does not say the same as the route                                        |

## Related

- [Roles](../people/roles.md): how people get rights
- [Use a plugin](./using.md#say-what-it-may-do): the same from the other side

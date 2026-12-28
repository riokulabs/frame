<!-- A test runs the commands on this page, so review a change here like code. -->

# Write a plugin and say what it may do

> **There are newer pages about this:** [Use a plugin](../../site/plugins/using.md) and [What a plugin may do](../../site/plugins/rights.md).

You write a plugin for the help desk. Somebody leaves a note about a ticket that waits too long, and the ticket gets a high priority. The note belongs to the plugin, the ticket to your app. So the plugin has to say what it wants to do with tickets, and the app has to agree. At the end the plugin gets a new version that wants more.

On this page you are both people: the author of the plugin and the app developer who enables it.

A test follows this page from top to bottom, so it stays true.

## Whom you have to trust

**Enable only a plugin whose author you trust, whatever it asks for.** Its code runs inside your app, with nothing around it. It can do all that your app can: read the password of the database, and with it every record, without any yes. A plugin that asks for nothing can do that too.

The manifest and your yes are still worth having. They hold a plugin that keeps to the rules, they catch mistakes, and they show what its author means to do. They stop no attack.

## What does not work yet

- **This page leaves out the code that does the work.** [Write and run an action](./write-an-action.md) shows how to write it. What the plugin may do is read and checked, and a mistake stops the app from starting.
- **This page starts no app.** [Start the help desk](../../tests/support/first-start/README.md) does, with two plugins of the framework.
- **This page leaves out hooks,** the code of a plugin that takes part in an action of somebody else.

## Before you begin

Follow [Describe your data](./describe-your-data.md) first, and go on in its folder `help-desk`. If you also followed [Say who may do what](./who-may-do-what.md), each check below shows its warning about the role `customer`, and not the one about actions that no role allows. After [Write and run an action](./write-an-action.md), `register` stands among the actions of `customer`. If your clone is older than this page, run `git pull` in `frame`, then its install and build commands again. The files, as they are at the end, are also in [`tests/fixtures/guide-plugin/`](../../tests/fixtures/guide-plugin).

## 1. Write a plugin with data of its own

`plugins/reminder/package.json`:

```json
{
  "name": "reminder",
  "version": "1.0.0",
  "type": "module"
}
```

A plugin describes its data as an app does. The name of its collection begins with the key of the plugin and a dot:

`plugins/reminder/schema/note.json`:

```json
{
  "format": 1,
  "id": "col_rem_note",
  "name": "reminder.note",
  "plural": "notes",
  "scope": "workspace",
  "title": "text",
  "fields": [
    { "id": "fld_rem_text", "name": "text", "type": "string", "max": 200, "required": true, "personal": true },
    {
      "id": "fld_rem_ticket",
      "name": "ticket",
      "type": "relation",
      "target": "ticket",
      "required": true,
      "onDelete": "cascade",
      "personal": false
    }
  ]
}
```

The manifest names the collection and the action, so that everybody can read what the plugin brings before any of its code runs:

`plugins/reminder/plugin.manifest.json`:

```json
{
  "format": 1,
  "framework": "~0.0.0",
  "key": "reminder",
  "module": "./index.ts",
  "schema": ["reminder.note"],
  "actions": ["reminder.note.leave"]
}
```

For now, the action only writes a note:

`plugins/reminder/index.ts`:

```ts
import { defineAction, definePlugin, id, text } from "@unpublished/sdk";

const leave = defineAction("reminder.note.leave", {
  summary: "Leave a note about a ticket that waits too long",
  input: { ticket: id("ticket"), text: text({ required: true }) },
  output: {},
  writes: ["reminder.note"],
  risk: "low",
  run() {
    throw new Error("This page leaves out the work.");
  },
});

export default definePlugin({ key: "reminder", contributes: [leave] });
```

The name of an action begins with a collection of the plugin, here `reminder.note`. So a plugin needs a collection of its own before it can have an action.

Now the app enables the plugin:

`package.json`:

```json
{
  "name": "help-desk",
  "private": true,
  "type": "module",
  "dependencies": {
    "reminder": "file:./plugins/reminder"
  }
}
```

`app.config.json`:

```json
{
  "app": "help-desk",
  "plugins": ["reminder"]
}
```

```sh
npm install --silent
node lock.ts
node check.ts
```

```text
The app is locked.
warning access.unused_action
  No role allows these actions, so nobody can use them: ticket.close, ticket.escalate, ticket.reopen, ticket.wait.
  Where: schema/ticket.json, actions/escalate.ts
  Fix: give a role a grant for each, such as allow("ticket.close"), or remove it.
customer: create, delete, restore, update
reminder.note: create, delete, leave, restore, update
ticket: close, create, delete, escalate, reopen, restore, update, wait
```

**What belongs to the plugin needs no yes.** The framework made the usual actions for its notes too, and `leave` stands among them.

## 2. Write to a collection of the app

The action shall also give the ticket a high priority. Say so in `writes`:

`plugins/reminder/index.ts`:

```ts
import { defineAction, definePlugin, id, text } from "@unpublished/sdk";

const leave = defineAction("reminder.note.leave", {
  summary: "Leave a note about a ticket that waits too long",
  input: { ticket: id("ticket"), text: text({ required: true }) },
  output: {},
  writes: ["reminder.note", "ticket.priority"],
  risk: "low",
  run() {
    throw new Error("This page leaves out the work.");
  },
});

export default definePlugin({ key: "reminder", contributes: [leave] });
```

```sh
node check.ts
```

```text
error action.write_not_allowed
  reminder.note.leave says that it writes ticket.priority, but the app does not let reminder (reminder) write ticket. If the app allows it, this plugin, also in later versions, could create, change and delete all records of ticket.
  Where: reminder (reminder): reminder.note.leave: writes[1]
  Fix: if you want this, add "ticket" to mayWrite["reminder"] in app.config.json. Otherwise take the plugin out.
```

The app does not start until its developer decides. Say yes with `mayWrite`:

`app.config.json`:

```json
{
  "app": "help-desk",
  "plugins": ["reminder"],
  "mayWrite": { "reminder": ["ticket"] }
}
```

```sh
node check.ts
```

```text
warning access.unused_action
  No role allows these actions, so nobody can use them: ticket.close, ticket.escalate, ticket.reopen, ticket.wait.
  Where: schema/ticket.json, actions/escalate.ts
  Fix: give a role a grant for each, such as allow("ticket.close"), or remove it.
customer: create, delete, restore, update
reminder.note: create, delete, leave, restore, update
ticket: close, create, delete, escalate, reopen, restore, update, wait
```

**This yes is wide.** The plugin says today that it writes one field. But the yes is for the whole collection, and for later versions too, as the message says. Give it only if this plugin may have all your tickets.

## 3. Give the plugin rights of its own

Whoever leaves a note may not be allowed to see the priority of a ticket. The plugin needs it all the same, to leave alone what is high already. So its action runs with a role of its own instead of the rights of the person, who still needs the right to `reminder.note.leave`. That takes three steps: the manifest says what the role may do, the action names it, and the app agrees.

`plugins/reminder/plugin.manifest.json`:

```json
{
  "format": 1,
  "framework": "~0.0.0",
  "key": "reminder",
  "module": "./index.ts",
  "schema": ["reminder.note"],
  "actions": ["reminder.note.leave"],
  "runsAs": {
    "role": "reminder.system",
    "grants": [{ "right": "ticket.read", "fields": ["priority"] }]
  }
}
```

The role is always called `<key>.system`. A grant is the name of a right, such as `"ticket.read"`, or an object as here. `fields` limits it to some fields, and `where` to some records. **Ask for as little as you can:** whoever enables the plugin reads this list.

`plugins/reminder/index.ts`:

```ts
import { defineAction, definePlugin, id, text } from "@unpublished/sdk";

const leave = defineAction("reminder.note.leave", {
  summary: "Leave a note about a ticket that waits too long",
  input: { ticket: id("ticket"), text: text({ required: true }) },
  output: {},
  writes: ["reminder.note", "ticket.priority"],
  runsAs: "reminder.system",
  risk: "low",
  run() {
    throw new Error("This page leaves out the work.");
  },
});

export default definePlugin({ key: "reminder", contributes: [leave] });
```

The manifest changed, so lock the app again before you check it:

```sh
node lock.ts
node check.ts
```

```text
The app is locked.
error access.needs_yes
  This plugin asks for the right "ticket.read", which belongs to the app. If the app allows it, this plugin, also in later versions, could read every field of all records of ticket.
  Where: reminder: plugin.manifest.json: runsAs.grants[0]
  Fix: add it under "mayUse" for "reminder" in app.config.json, or take the plugin out.
```

Reading needs a yes as well, and this one is wide too: the plugin asks for one field now, but the yes is for the right itself, also in later versions. It stands in `mayUse`:

`app.config.json`:

```json
{
  "app": "help-desk",
  "plugins": ["reminder"],
  "mayWrite": { "reminder": ["ticket"] },
  "mayUse": { "reminder": ["ticket.read"] }
}
```

```sh
node check.ts
```

```text
warning access.wide_child
  "reminder.system" can read a ticket whose requester it may not read: a record of customer.
  Where: reminder: plugin.manifest.json: runsAs.grants[0]
  Fix: check that the plugin needs this. A manifest cannot ask whether the requester is readable.
warning access.unused_action
  No role allows these actions, so nobody can use them: ticket.close, ticket.escalate, ticket.reopen, ticket.wait.
  Where: schema/ticket.json, actions/escalate.ts
  Fix: give a role a grant for each, such as allow("ticket.close"), or remove it.
customer: create, delete, restore, update
reminder.note: create, delete, leave, restore, update
ticket: close, create, delete, escalate, reopen, restore, update, wait
```

**The warning stops nothing,** and here it is no mistake. A ticket points to a customer, and the plugin may read tickets but no customers. It asks for the priority alone, so it does not even see who the customer is.

You cannot agree to a part. If the plugin asks for a right that you do not give, the app does not start, and you leave the plugin out.

## 4. Know which yes is for what

| In `app.config.json` | You name                       | Needed when                                                                                                        | It covers                                                                    |
| -------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| `mayWrite`           | a collection, `ticket`         | an action of the plugin has a collection of yours in `writes`                                                      | creating, changing and deleting all its records, with every field            |
| `mayUse`             | a right, `ticket.read`         | the plugin's role asks for a right to something that is not its own, or has a condition that looks at such records | this right, for as many records and fields as the manifest says at that time |
| `mayHear`            | an event, `ticket.escalated`   | the plugin follows an event that an action of yours names                                                          | every time that it happens, with the ID of the record                        |
| `mayOpen`            | an address, `GET /surveys/:id` | a route of the plugin is open to anybody, takes signed messages, or reads with the plugin's role                   | this method at this address, for exactly what you wrote                      |

Some things to know:

- **A role in the manifest does not limit `writes`.** The action above changes tickets, although its role may only read them: its yes is `mayWrite`. To see what you agreed to, read `mayWrite` and `mayUse`, never one of them alone. What its code could do is more, as [said above](#whom-you-have-to-trust).
- **All go by the name of the package,** which can differ from the key, such as `@example/reminder` and `reminder`.
- **A yes in `mayWrite` or `mayUse` that no plugin asks for has no effect, and nothing tells you.** So when you take a plugin out, take its yes out too. In `mayOpen`, a yes for an address that an enabled plugin does not have, or that needs none, stops the start.
- **The fields that a plugin added to your collections stay in the database when you take it out,** with their values. The app no longer shows them. Taking it out needs a migration, and so does putting it back. After that, the values are there again.

### Routes and services of a plugin

A plugin can bring routes, services and singletons. They stand in `contributes`, as `route("GET /reminders", { handle })` does in an app, and by their names in the manifest: `"routes": [{ "name": "GET /reminders" }]`, `"services": ["notes"]` and `"singletons": ["client"]`.

- **A route reads only what both may read,** whoever calls it and the role of the plugin. With `runsAs: "reminder.system"` it is the role alone.
- **You open it, not the plugin.** A route for anybody, or one with `runsAs`, is closed until `mayOpen` says the same as the route: `"mayOpen": { "reminder": { "GET /reminders": { "from": "anyone" } } }`. The other word is `"runsAs": true`. The start and the check name each closed route and the text to write. If an update opens it further, your old yes no longer fits, and it is closed again.
- **`roles` cannot stand there,** because a plugin does not know your roles. Write a rule around the address: `around("/reminders", { roles: ["agent"] })`.
- **To change it,** write `replace` or `remove` for its address, as in [Write your first route](./your-first-route.md).
- **A `load` belongs to nobody.** If you import one from a plugin and list it in a route of your own, its code reads with all rights of whoever calls your route.
- **Its services and singletons are private.** Your code and other plugins cannot use them, also if they import them. The `create` of a singleton gets the `settings` of the plugin, and no secret of your app.

A route that changes records names its `action` and what it `writes`, in the code and in the manifest. It is an action of the plugin, so all that you read above holds for it:

- **Whoever calls it needs the right to its action,** which you give in a role, such as `allow("reminder.note.add")`. A route for members with `POST`, `PUT`, `PATCH` or `DELETE` always has one, also if its `writes` is empty.
- **It needs `mayWrite` for your collections,** and inside the change, the rights of the caller and of the plugin both count.

A route for signed messages, such as those of Stripe, needs `"from": "signed"` and `"runsAs": true` in `mayOpen`. Its secret is a setting of the plugin: `signed(stripe, { secret: "setting:webhookSecret" })` in the code, `"webhookSecret": { "type": "string", "secret": true }` in the manifest, and the place of its text under `settings` in your `app.config.json`. The role of the plugin needs the right to the action, because nobody is signed in.

## 5. See what an update changes

The author publishes version 1.1.0. It also wants to read how a ticket was solved:

`plugins/reminder/package.json`:

```json
{
  "name": "reminder",
  "version": "1.1.0",
  "type": "module"
}
```

`plugins/reminder/plugin.manifest.json`:

```json
{
  "format": 1,
  "framework": "~0.0.0",
  "key": "reminder",
  "module": "./index.ts",
  "schema": ["reminder.note"],
  "actions": ["reminder.note.leave"],
  "runsAs": {
    "role": "reminder.system",
    "grants": [{ "right": "ticket.read", "fields": ["priority", "resolution"] }]
  }
}
```

```sh
node check.ts
```

```text
error app.lock_mismatch
  The app is not what its lock file records.
  reminder: version was "1.0.0", is "1.1.0"
  reminder: runsAs["grants"][0]["fields"] now has "resolution"
  Where: plugins.lock.json
  Fix: if you want this, lock the app and commit the file. Otherwise install what it records.
```

The app does not start when the version or the manifest of a plugin is not what you locked. **This is the only time that you are told.** You said yes to `ticket.read` before, and the new version asks for no other right. So once you lock the app, it starts, and nobody asks for a yes again.

Read each line about `runsAs` before you lock. **A line that says that something is gone can mean more rights, not fewer:** a grant without its `fields` is for every field, and one without its `where` is for every record. Look at the manifest itself when you are not sure.

**Changed code with the same version and the same manifest is not noticed here.** For a package from a registry, the lock file of your package manager does that. For a folder, as in this guide, nothing does, so look at the change in the code yourself.

If you agree, lock the app, and commit the lock file:

```sh
node lock.ts
node check.ts
```

```text
The app is locked.
warning access.wide_child
  "reminder.system" can read a ticket whose requester it may not read: a record of customer.
  Where: reminder: plugin.manifest.json: runsAs.grants[0]
  Fix: check that the plugin needs this. A manifest cannot ask whether the requester is readable.
warning access.unused_action
  No role allows these actions, so nobody can use them: ticket.close, ticket.escalate, ticket.reopen, ticket.wait.
  Where: schema/ticket.json, actions/escalate.ts
  Fix: give a role a grant for each, such as allow("ticket.close"), or remove it.
customer: create, delete, restore, update
reminder.note: create, delete, leave, restore, update
ticket: close, create, delete, escalate, reopen, restore, update, wait
```

If a new version asks for another right, such as `customer.read`, or writes to another collection of yours, the check asks for your yes as it did above. **But it may write other fields of `ticket` without a word:** what an action writes stands in the code of the plugin and not in its manifest, so the lock file shows only the new version number. That is going to change: by [RFC 20](../rfcs/0020-an-app-from-its-files.md) the manifest names it, and by [RFC 15](../rfcs/0015-the-lock-file.md) the message says where a plugin may do more.

## Where to read on

| What                                                   | Where                                                        |
| ------------------------------------------------------ | ------------------------------------------------------------ |
| Services and settings of a plugin                      | [A first app with plugins](./first-app.md)                   |
| The code of an action                                  | [Write and run an action](./write-an-action.md)              |
| Roles for people, and limits that hold for plugins too | [Say who may do what](./who-may-do-what.md)                  |
| What an action of a plugin may write                   | [RFC 14](../rfcs/0014-action-definitions-and-the-catalog.md) |
| All rules for the role of a plugin                     | [RFC 22](../rfcs/0022-access-rules.md)                       |
| What the lock file records                             | [S-013](../specs/S-013-lock-what-was-resolved.md)            |

<!-- A test runs the commands on this page, so review a change here like code. -->

# Describe your data

You describe the data of a small help desk: customers and their tickets. A ticket points to a customer and has a status that only moves in the ways you allow. Then you ask the framework whether
all of it fits together, without starting anything. From your description, it also makes the actions with which people will create, change and close a ticket. At the end you add an action of your own.

Everything on this page works today. A test follows it from top to bottom, so it stays true.

## What does not work yet

- **This page starts no app and needs no database.** It reads and checks your description. [Start the help desk](../../tests/support/first-start/README.md) goes on from there: with the same description, it makes the tables, and people sign up and open tickets.
- **An app with a mistake does not start.** `runApp` finds the same mistakes as the check on this page. `lockApp` and `startApp` do not look for them.
- **Restoring a record after its collection changed.** If you added or removed a field since the record was deleted, the answer is `migration.release_too_old`, and it stays in the trash.
- **Fields of the types `number` and `file`.** An app that runs cannot create a record in a collection with a `number`. The type `file` is refused by the check.
- **A field cannot point to several records.** Until it can, a book with two authors needs a third collection, `authorship`, with a relation to `book` and one to `author`: one record for each author of a book.
- **A fill value for the records that are there.** You can plan a migration with one, but no database can run it yet: it stops before anything changes ([issue 1158](https://github.com/riokulabs/frame/issues/1158)).
- **A field that you add or make `unique` later.** `migrate plan` refuses it with "not possible yet" ([issue 269](https://github.com/riokulabs/frame/issues/269)). In a new collection it works.
- **`takes`, and work that runs later.** The check refuses both with "not possible yet": a collection whose records each take something, such as a room, and a job or an action with `later`.
- **A transition with an `event`.** The check accepts it, but in an app that runs, the action fails and nothing is saved. Leave `event` out for now.
- **The framework cannot be installed, and has no license.** [A first app with plugins](./first-app.md) says what that means.

**Where to import from:** the packages have names for the time being, such as `@unpublished/runtime`. The [RFCs](../rfcs/README.md) write `@scope/sdk` in their examples: that is `@unpublished/sdk`. The code of
an app or a plugin imports from it. The other packages, such as `kernel`, are only for the small files on these pages.

## Before you begin

You need git and Node.js 26.15.1 or a later 26.x. Get the framework, build it, and make a folder for your app inside the clone:

```sh
git clone https://github.com/riokulabs/frame.git
cd frame
npx --yes pnpm@12.29.0 install
node --run build
mkdir help-desk
cd help-desk
```

Your folder stands inside the clone, so the repository's own `node --run check` fails while it is there. Move the folder away before you run that.

If you have a clone from the first guide, run `git pull` in `frame` and go on from the third line: the clone may be older than this page. All files below go in `help-desk`, and all commands run there. You also find them in
[`tests/fixtures/guide-data/`](../../tests/fixtures/guide-data).

## 1. Make an app without plugins

`package.json`:

```json
{
  "name": "help-desk",
  "private": true,
  "type": "module"
}
```

`app.config.json`:

```json
{
  "app": "help-desk",
  "plugins": []
}
```

Two small files lock the app and check it. Inside the clone, `npx fw-dev resolve` and `npx fw-dev check` do the same, but the check of the command line does not list the actions. `inWords` gives a problem as a text: its code, what is wrong, its place and a way to fix it.

The first file writes the lock file, which records the plugins of an app. This app has none, but it needs the file all the same:

`lock.ts`:

```ts
import { inWords, lockApp } from "@unpublished/kernel";

const outcome = await lockApp(import.meta.dirname);
if (outcome.ok) {
  console.log("The app is locked.");
} else {
  process.stderr.write(outcome.problems.map(inWords).join(""));
  process.exit(1);
}
```

The second one is the check. `prepareApp` reads the whole app and starts nothing. With `outside: false` it reads no variable and no password, so the check works before the app has any. If all is well, this file prints each collection with its actions:

`check.ts`:

```ts
import { inWords, warningInWords } from "@unpublished/kernel";
import { prepareApp } from "@unpublished/runtime";

const prepared = await prepareApp(import.meta.dirname, {}, { outside: false });
if (!prepared.ok) {
  process.stderr.write(prepared.problems.map(inWords).join(""));
  process.exit(1);
}

const { model, actions, warnings } = prepared.value;
process.stderr.write(warnings.map(warningInWords).join(""));
for (const { name } of model.collections) {
  const own = actions.catalog.filter((action) => action.name.startsWith(`${name}.`));
  console.log(`${name}: ${own.map((action) => action.name.slice(name.length + 1)).join(", ")}`);
}
process.exit(0);
```

```sh
node lock.ts
```

```text
The app is locked.
```

## 2. Describe the customers

A **collection** is a kind of record. Each has its own JSON file in the folder `schema/`:

`schema/customer.json`:

```json
{
  "format": 1,
  "id": "col_customer",
  "name": "customer",
  "plural": "customers",
  "scope": "workspace",
  "title": "name",
  "fields": [
    { "id": "fld_cu_name", "name": "name", "type": "string", "max": 120, "required": true, "personal": true },
    { "id": "fld_cu_email", "name": "email", "type": "string", "max": 200, "required": true, "personal": true }
  ]
}
```

| Key              | Meaning                                                                                                     |
| ---------------- | ----------------------------------------------------------------------------------------------------------- |
| `format`         | The version of this kind of file. So far there is only 1                                                    |
| `id`             | You make it up once: `col_` for a collection, `fld_` for a field. It never changes, also when the name does |
| `name`, `plural` | What code and addresses use                                                                                 |
| `scope`          | `workspace`: each company or group that uses your app has its own records. `global`: all share them         |
| `title`          | The field that is shown where another record points to this one                                             |
| `personal`       | Whether the field holds data about a person. For free text, say `true`: people write names there            |

Check it:

```sh
node check.ts
```

```text
customer: create, delete, restore, update
```

You wrote no action, and there are four. Every way to change data is an action, and these four come with each collection. If no line begins with `customer`, no file was found: the folder has to be called `schema/`. For a name that is close to it, such as `schemas/`, a warning says so. The check shows warnings only when it finds no mistake.

## 3. Describe the tickets

`schema/ticket.json`:

```json
{
  "format": 1,
  "id": "col_ticket01",
  "name": "ticket",
  "plural": "tickets",
  "scope": "workspace",
  "title": "subject",
  "fields": [
    { "id": "fld_tk_subject", "name": "subject", "type": "string", "max": 200, "required": true, "personal": true },
    {
      "id": "fld_tk_priority",
      "name": "priority",
      "type": "enum",
      "options": ["low", "normal", "high"],
      "default": "normal",
      "personal": false
    },
    {
      "id": "fld_tk_requester",
      "name": "requester",
      "type": "relation",
      "target": "customer",
      "required": true,
      "onDelete": "restrict",
      "personal": true
    },
    { "id": "fld_tk_resolution", "name": "resolution", "type": "text", "personal": true },
    {
      "id": "fld_tk_status",
      "name": "status",
      "type": "state",
      "personal": false,
      "initial": "open",
      "states": [
        { "id": "st_open", "name": "open", "category": "active" },
        { "id": "st_waiting", "name": "waiting", "category": "waiting" },
        { "id": "st_closed", "name": "closed", "category": "done", "effects": ["locked"] }
      ],
      "transitions": [
        { "action": "wait", "from": ["open"], "to": "waiting" },
        { "action": "close", "from": ["open", "waiting"], "to": "closed", "require": ["resolution"] },
        { "action": "reopen", "from": ["waiting", "closed"], "to": "open" }
      ]
    }
  ]
}
```

Three kinds of field are new:

- **`enum`** is one of a few values.
- **`relation`** points to a record of another collection. `restrict` means that a customer with tickets cannot be deleted.
- **`state`** is a status. It has the states, and the **transitions**: the only ways from one to another. A closed ticket is `locked`, so nobody edits it by accident. To close one, there has to be a `resolution`.
  The `category` tells what a state means, whatever its name is: `new`, `active`, `waiting`, `done` or `canceled`.

These are the types that you need most often:

| Type                 | For                                                                              |
| -------------------- | -------------------------------------------------------------------------------- |
| `string`, `text`     | A short text with a `max`, and a long one                                        |
| `integer`, `decimal` | A number that somebody enters. `decimal` needs a `precision` and a `scale`       |
| `number`             | A number that counts up by itself, such as that of a ticket. Nobody can enter it |
| `money`              | An amount with its currency                                                      |
| `boolean`            | Yes or no                                                                        |
| `date`, `datetime`   | A day, and a moment                                                              |

Now check both files:

```sh
node check.ts
```

```text
warning access.unused_action
  No role allows these actions, so nobody can use them: ticket.close, ticket.reopen, ticket.wait.
  Where: schema/ticket.json
  Fix: give a role a grant for each, such as allow("ticket.close"), or remove it.
customer: create, delete, restore, update
ticket: close, create, delete, reopen, restore, update, wait
```

The warning is no mistake yet. Nobody may do anything until a role allows it, and this app has no roles. [Say who may do what](./who-may-do-what.md) writes them. Until then, each check on this page says so.

Each transition became an action. So `ticket.update` cannot change the status: that takes `ticket.close`, `ticket.wait` or `ticket.reopen`, and each only from the states that you named.

## 4. See what a mistake looks like

Let the ticket point to `customers`, which is a mistake that everybody makes once:

`schema/ticket.json`:

```json
{
  "format": 1,
  "id": "col_ticket01",
  "name": "ticket",
  "plural": "tickets",
  "scope": "workspace",
  "title": "subject",
  "fields": [
    { "id": "fld_tk_subject", "name": "subject", "type": "string", "max": 200, "required": true, "personal": true },
    {
      "id": "fld_tk_priority",
      "name": "priority",
      "type": "enum",
      "options": ["low", "normal", "high"],
      "default": "normal",
      "personal": false
    },
    {
      "id": "fld_tk_requester",
      "name": "requester",
      "type": "relation",
      "target": "customers",
      "required": true,
      "onDelete": "restrict",
      "personal": true
    },
    { "id": "fld_tk_resolution", "name": "resolution", "type": "text", "personal": true },
    {
      "id": "fld_tk_status",
      "name": "status",
      "type": "state",
      "personal": false,
      "initial": "open",
      "states": [
        { "id": "st_open", "name": "open", "category": "active" },
        { "id": "st_waiting", "name": "waiting", "category": "waiting" },
        { "id": "st_closed", "name": "closed", "category": "done", "effects": ["locked"] }
      ],
      "transitions": [
        { "action": "wait", "from": ["open"], "to": "waiting" },
        { "action": "close", "from": ["open", "waiting"], "to": "closed", "require": ["resolution"] },
        { "action": "reopen", "from": ["waiting", "closed"], "to": "open" }
      ]
    }
  ]
}
```

```sh
node check.ts
```

```text
error schema.unknown_collection
  "customers" is no collection. These are the collections: "core.member", "customer", "ticket".
  Where: schema/ticket.json: fields[2].target
  Fix: write one of these, or enable the plugin that brings it.
```

The message has a code, the place, and what you can write there. One run names every mistake inside the files. When these are gone, the next one names what does not fit between them, such as this wrong target. Put the right name back:

`schema/ticket.json`:

```json
{
  "format": 1,
  "id": "col_ticket01",
  "name": "ticket",
  "plural": "tickets",
  "scope": "workspace",
  "title": "subject",
  "fields": [
    { "id": "fld_tk_subject", "name": "subject", "type": "string", "max": 200, "required": true, "personal": true },
    {
      "id": "fld_tk_priority",
      "name": "priority",
      "type": "enum",
      "options": ["low", "normal", "high"],
      "default": "normal",
      "personal": false
    },
    {
      "id": "fld_tk_requester",
      "name": "requester",
      "type": "relation",
      "target": "customer",
      "required": true,
      "onDelete": "restrict",
      "personal": true
    },
    { "id": "fld_tk_resolution", "name": "resolution", "type": "text", "personal": true },
    {
      "id": "fld_tk_status",
      "name": "status",
      "type": "state",
      "personal": false,
      "initial": "open",
      "states": [
        { "id": "st_open", "name": "open", "category": "active" },
        { "id": "st_waiting", "name": "waiting", "category": "waiting" },
        { "id": "st_closed", "name": "closed", "category": "done", "effects": ["locked"] }
      ],
      "transitions": [
        { "action": "wait", "from": ["open"], "to": "waiting" },
        { "action": "close", "from": ["open", "waiting"], "to": "closed", "require": ["resolution"] },
        { "action": "reopen", "from": ["waiting", "closed"], "to": "open" }
      ]
    }
  ]
}
```

Some things are worth a word, and stop nothing. Leave out whether the address of a customer is about a person:

`schema/customer.json`:

```json
{
  "format": 1,
  "id": "col_customer",
  "name": "customer",
  "plural": "customers",
  "scope": "workspace",
  "title": "name",
  "fields": [
    { "id": "fld_cu_name", "name": "name", "type": "string", "max": 120, "required": true, "personal": true },
    { "id": "fld_cu_email", "name": "email", "type": "string", "max": 200, "required": true }
  ]
}
```

```sh
node check.ts
```

```text
warning schema.personal_not_set
  "email" does not say whether it holds data about a person. Until it does, it is treated as if it did.
  Where: schema/customer.json: fields[1]
  Fix: write "personal": true or "personal": false.
warning access.unused_action
  No role allows these actions, so nobody can use them: ticket.close, ticket.reopen, ticket.wait.
  Where: schema/ticket.json
  Fix: give a role a grant for each, such as allow("ticket.close"), or remove it.
customer: create, delete, restore, update
ticket: close, create, delete, reopen, restore, update, wait
```

The actions are there, so this was a warning. Until you decide, the framework is careful and treats the field as personal. Decide it:

`schema/customer.json`:

```json
{
  "format": 1,
  "id": "col_customer",
  "name": "customer",
  "plural": "customers",
  "scope": "workspace",
  "title": "name",
  "fields": [
    { "id": "fld_cu_name", "name": "name", "type": "string", "max": 120, "required": true, "personal": true },
    { "id": "fld_cu_email", "name": "email", "type": "string", "max": 200, "required": true, "personal": true }
  ]
}
```

## 5. Write an action of your own

The actions so far come from your description. For anything else you write one yourself: here, giving a ticket a high priority together with a reason. Each file below `actions/` exports one or more:

`actions/escalate.ts`:

```ts
import { defineAction, target, text } from "@unpublished/sdk";

export const escalate = defineAction("ticket.escalate", {
  summary: "Give a ticket a high priority, and say why",
  input: { ticket: target("ticket"), reason: text({ required: true }) },
  output: {},
  writes: ["ticket.priority"],
  risk: "low",
  run() {
    throw new Error("This action cannot take a ticket yet.");
  },
});
```

| Key       | Meaning                                                                    |
| --------- | -------------------------------------------------------------------------- |
| The name  | The collection, a dot, and a word of your own                              |
| `summary` | What it does, in one sentence for people                                   |
| `input`   | What it accepts. `target` is the ID of the ticket that it is about         |
| `output`  | What it answers. Nothing, here                                             |
| `writes`  | Everything that it may change, as a collection or one of its fields        |
| `risk`    | How bad a mistake would be: `low`, `risky` or `forbidden`                  |
| `run`     | The work itself. This page never runs it, so this one only throws an error |

```sh
node check.ts
```

```text
warning access.unused_action
  No role allows these actions, so nobody can use them: ticket.close, ticket.escalate, ticket.reopen, ticket.wait.
  Where: schema/ticket.json, actions/escalate.ts
  Fix: give a role a grant for each, such as allow("ticket.close"), or remove it.
customer: create, delete, restore, update
ticket: close, create, delete, escalate, reopen, restore, update, wait
```

`escalate` stands beside the others. The check loads the file for this, but never calls `run`. Whatever you write outside of the action does run, so keep it free of work.

Now let it claim that it changes the status:

`actions/escalate.ts`:

```ts
import { defineAction, target, text } from "@unpublished/sdk";

export const escalate = defineAction("ticket.escalate", {
  summary: "Give a ticket a high priority, and say why",
  input: { ticket: target("ticket"), reason: text({ required: true }) },
  output: {},
  writes: ["ticket.status"],
  risk: "low",
  run() {
    throw new Error("This action cannot take a ticket yet.");
  },
});
```

```sh
node check.ts
```

```text
error action.forbidden_write
  ticket.escalate says that it writes ticket.status, a state, which only a transition changes.
  Where: actions/escalate.ts: ticket.escalate: writes[0]
  Fix: call its transition.
```

The status moves only by its transitions, also for your own code. Put the priority back:

`actions/escalate.ts`:

```ts
import { defineAction, target, text } from "@unpublished/sdk";

export const escalate = defineAction("ticket.escalate", {
  summary: "Give a ticket a high priority, and say why",
  input: { ticket: target("ticket"), reason: text({ required: true }) },
  output: {},
  writes: ["ticket.priority"],
  risk: "low",
  run() {
    throw new Error("This action cannot take a ticket yet.");
  },
});
```

## 6. See what an action accepts

This page does not run the action, but the framework can already tell whether an input fits. This file asks twice, once with a good input and once with two mistakes in it:

`try-input.ts`:

```ts
import { inWords } from "@unpublished/kernel";
import { prepareApp } from "@unpublished/runtime";

const prepared = await prepareApp(import.meta.dirname, {}, { outside: false });
if (!prepared.ok) {
  process.stderr.write(prepared.problems.map(inWords).join(""));
  process.exit(1);
}

const { actions } = prepared.value;
const ticket = "0198c5a0-7c1e-7a35-9d55-3f0c2b6a1e44";
for (const input of [
  { ticket, reason: "The shop is closed." },
  { ticket: "42", reson: "The shop is closed." },
]) {
  const checked = actions.checkInput("ticket.escalate", input);
  if (checked.ok) {
    console.log("The input fits.");
  } else if (checked.code === "input.invalid") {
    console.log(checked.code);
    for (const { field, message } of checked.faults) {
      console.log(`${field}: ${message}`);
    }
  }
}
process.exit(0);
```

```sh
node try-input.ts
```

```text
The input fits.
input.invalid
ticket: Expected: an ID of version 7: 8, 4, 4, 4 and 12 digits from 0 to f in small letters, with hyphens between.
reason: Expected: a value.
reson: Expected: no field with this name.
```

Again one answer names everything that is wrong, and it repeats no value that was sent, only the name of a field that it does not know. `checkInput` looks at the form alone. It does not know whether there is such a ticket, or who asks.

## Give things new names

You can change a `name` at any time and keep the `id`. Change it in every place that uses it too, such as `target` and `title`: the check names those that it finds. The framework then knows that it is the same field, and its data stays. If you change the `id` too, you say that the old field is gone and a new one has come.
For the same reason, a copied field needs an ID of its own. If you forget it, the check says so.

## Add a text later

If you add a text (`string`) with a default, the records that a release from before still makes meanwhile have that text empty, not with the default. So a required one needs a fill value for them.

No database can run a migration with a fill value yet ([issue 1158](https://github.com/riokulabs/frame/issues/1158)). Without one, the migration runs, and every record from before has the field empty, although it is required. New records need a value.

## Where to read on

| What                                              | Where                                                      |
| ------------------------------------------------- | ---------------------------------------------------------- |
| Every key, every type of field, and all limits    | [S-020](../specs/S-020-read-the-schema-files.md)           |
| Several files and plugins that become one model   | [S-021](../specs/S-021-one-model-from-all-schema-files.md) |
| Which actions there are, and what each accepts    | [S-022](../specs/S-022-define-actions.md)                  |
| How the tables will change when your files change | [S-023](../specs/S-023-plan-a-migration.md)                |
| Who may do what                                   | [Say who may do what](./who-may-do-what.md)                |
| The code of an action, and what happens to it     | [Write and run an action](./write-an-action.md)            |
| Plugins                                           | [A first app with plugins](./first-app.md)                 |

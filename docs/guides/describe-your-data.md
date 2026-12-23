<!-- A test runs the commands on this page, so review a change here like code. -->

# Describe your data

You describe the data of a small help desk: customers and their tickets. A ticket points to a customer and has a status that only moves in the ways you allow. Then you ask the framework whether
all of it fits together, without starting anything. From your description, it also makes the actions with which people will create, change and close a ticket.

Everything on this page works today. A test follows it from top to bottom, so it stays true.

## What does not work yet

- **Nothing is saved.** Your description is read and checked, but no page here needs a database, and no record can be created. [The build plan](../roadmap.md#build-plan) says when that comes.
- **Starting an app does not look at your data yet.** Only the check on this page does. An app with a mistake in `schema/` still starts.
- **An action of your own and roles have no effect.** The folders `actions/` and `access/` are not read, and nothing tells you so. They come to this page when they work.
- **A field cannot point to several records,** and a plugin cannot add a field to a collection of yours.
- **The framework cannot be installed, and has no license.** [A first app with plugins](./first-app.md) says what that means.

**Where to import from:** the packages have names for the time being, such as `@unpublished/runtime`. The [RFCs](../rfcs/README.md) write `@scope/sdk` in their examples. That package does not exist yet. What it
will offer, such as `defineAction`, is in `@unpublished/contracts` today.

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

If you have a clone from the first guide, only the last two lines are needed. All files below go in `help-desk`, and all commands run there. You also find them in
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

There is no command line yet, so three small files take its place. The first one prints what is wrong:

`print-problems.ts`:

```ts
type Place = string | { plugin?: string; file?: string; place?: string };

interface Problem {
  code: string;
  message: string;
  where: readonly Place[];
  fix: string;
}

export function printProblems(problems: readonly Problem[]) {
  for (const { code, message, where, fix } of problems) {
    const places = where.map((at) =>
      typeof at === "string" ? at : [at.plugin, at.file, at.place].filter(Boolean).join(": "),
    );
    console.error(`${code}\n${message}\nWhere: ${places.join(", ")}\nFix: ${fix}`);
  }
}
```

The second one writes the lock file, which records the plugins of an app. This app has none, but it needs the file all the same:

`lock.ts`:

```ts
import { lockApp } from "@unpublished/kernel";
import { printProblems } from "./print-problems.ts";

const outcome = await lockApp(import.meta.dirname);
if (outcome.ok) {
  console.log("The app is locked.");
} else {
  printProblems(outcome.problems);
  process.exit(1);
}
```

The third one is the check. `prepareApp` reads the whole app and starts nothing. If all is well, this file prints each collection with its actions:

`check.ts`:

```ts
import { prepareApp } from "@unpublished/runtime";
import { printProblems } from "./print-problems.ts";

const prepared = await prepareApp(import.meta.dirname);
if (!prepared.ok) {
  printProblems(prepared.problems);
  process.exit(1);
}

const { model, actions, warnings } = prepared.value;
printProblems(warnings);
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
| `personal`       | Whether the field holds data about a person                                                                 |

Check it:

```sh
node check.ts
```

```text
customer: create, delete, restore, update
```

You wrote no action, and there are four. Every way to change data is an action, and these four come with each collection.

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
    { "id": "fld_tk_subject", "name": "subject", "type": "string", "max": 200, "required": true, "personal": false },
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
    { "id": "fld_tk_resolution", "name": "resolution", "type": "text", "personal": false },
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
- **`state`** is a status. It has the states, and the **transitions**: the only ways from one to another. A closed ticket is `locked`, so nobody edits it by accident. To close one, there has to be a
  `resolution`.

```sh
node check.ts
```

```text
customer: create, delete, restore, update
ticket: close, create, delete, reopen, restore, update, wait
```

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
    { "id": "fld_tk_subject", "name": "subject", "type": "string", "max": 200, "required": true, "personal": false },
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
    { "id": "fld_tk_resolution", "name": "resolution", "type": "text", "personal": false },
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
schema.unknown_collection
"customers" is no collection. These are the collections: "core.member", "customer", "ticket".
Where: schema/ticket.json: fields[2].target
Fix: write one of these, or enable the plugin that brings it.
```

The message has a code, the place, and what you can write there. One run names all that it can find, so you do not repair one only to meet the next. Put the right name back:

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
    { "id": "fld_tk_subject", "name": "subject", "type": "string", "max": 200, "required": true, "personal": false },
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
    { "id": "fld_tk_resolution", "name": "resolution", "type": "text", "personal": false },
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
schema.personal_not_set
"email" does not say whether it holds data about a person. Until it does, it is treated as if it did.
Where: schema/customer.json: fields[1]
Fix: write "personal": true or "personal": false.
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

## Give things new names

You can change a `name` at any time and keep the `id`. The framework then knows that it is the same field, and its data stays. If you change the `id` too, you say that the old field is gone and a new one has come.
For the same reason, a copied field needs an ID of its own. If you forget it, the check says so.

## Where to read on

| What                                              | Where                                                      |
| ------------------------------------------------- | ---------------------------------------------------------- |
| Every key, every type of field, and all limits    | [S-020](../specs/S-020-read-the-schema-files.md)           |
| Several files and plugins that become one model   | [S-021](../specs/S-021-one-model-from-all-schema-files.md) |
| Which actions there are, and what each accepts    | [S-022](../specs/S-022-define-actions.md)                  |
| How the tables will change when your files change | [S-023](../specs/S-023-plan-a-migration.md)                |
| Plugins                                           | [A first app with plugins](./first-app.md)                 |

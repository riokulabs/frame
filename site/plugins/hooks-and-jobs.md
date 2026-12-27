# Hooks and jobs of a plugin

A hook is how a plugin takes part in an action that it did not write. This one stops a customer from having too many open invoices, in every app that enables it.

```ts title="plugins/limits/index.ts"
import { defineHook, definePlugin, refuse } from "@unpublished/sdk";

const openInvoices = defineHook("limits.open-invoices", {
  on: "invoice.create",
  at: "before",
  async run({ data, settings }, { input }) {
    const open = await data.invoice.count({ customer: String(input["customer"]), status: "open" });
    if (open >= settings.get<number>("most")) {
      refuse("This customer has too many open invoices.");
    }
  },
});

export default definePlugin({ key: "limits", contributes: [openInvoices] });
```

```json title="plugins/limits/plugin.manifest.json"
{
  "format": 1,
  "framework": "~0.0.0",
  "key": "limits",
  "module": "./index.ts",
  "hooks": [{ "id": "limits.open-invoices", "on": "invoice.create", "at": "before" }],
  "runsAs": {
    "role": "limits.system",
    "grants": [{ "right": "invoice.read", "fields": ["customer", "status"] }]
  },
  "settings": {
    "type": "object",
    "properties": { "most": { "type": "integer", "minimum": 1, "default": 3 } }
  }
}
```

```json title="plugins/limits/package.json"
{ "name": "limits", "version": "1.0.0", "type": "module" }
```

The app has to allow it `invoice.read`: see [what a plugin may do](./rights.md). Whoever creates one invoice too many hears 409 with this sentence, and `hook` says who refused: `"limits.open-invoices"`.

## What is different from a hook of the app

Everything on the page about [hooks](../core/hooks.md) holds here too, with these differences:

|                  | A hook of the app                | A hook of a plugin                                                         |
| ---------------- | -------------------------------- | -------------------------------------------------------------------------- |
| Its name         | `app.` and a word                | The key and a word                                                         |
| Whose rights     | Those of whoever runs the action | The role of the plugin, whoever runs the action                            |
| So `count` gives | What this person may see         | All open invoices of the customer, also those that this person may not see |
| In the manifest  |                                  | `id`, `on`, `at`, and `"optional": true` if the code has it                |

- **Without `runsAs` in the manifest, it can read nothing,** not even its own records.
- **It tells something about hidden records.** Whoever hears "too many open invoices" knows that there are some. Say no more than you have to.
- **It belongs to the action.** An app that writes `data.invoice.create(…)` in its own code passes it by. [Hooks](../core/hooks.md#when-it-runs-and-when-not) has the table.
- **The order:** all hooks on an action run by their names in the alphabet, those of the app and of all plugins together. `before` and `after` may name a hook of a plugin that an app does not have.

There is only `at: "before"`. A hook inside the transaction, or one that runs when a field changes, is [not there yet](../not-there-yet.md#plugins).

## A job

A plugin starts its jobs with `later`, in its own routes and actions. This one takes a letter, and sends it afterwards:

```ts title="plugins/letters/index.ts"
import { definePlugin, id, job, route, singleton, string } from "@unpublished/sdk";

const post = singleton("post", {
  create: ({ settings, log }) => ({
    async send(letter: string) {
      // Here you would call another program, as settings.get("sender").
      log.info("a letter is sent", { letter, signed: settings.get("sender") !== undefined });
    },
  }),
});

const send = job("letters.letter.send", {
  input: { letter: id("letters.letter", { required: true }) },
  async run({ input, data, use }) {
    const { id: letter } = await data["letters.letter"].get(input.letter);
    await use(post).send(letter);
  },
});

const write = route("POST /letters", {
  action: "letters.letter.write",
  writes: ["letters.letter"],
  body: { text: string({ required: true, max: 200 }) },
  async handle({ body, data, later }) {
    const { id: letter } = await data["letters.letter"].create({ text: body.text });
    later(send, { letter });
    return { letter };
  },
});

export default definePlugin({ key: "letters", contributes: [post, send, write] });
```

```json title="plugins/letters/plugin.manifest.json"
{
  "format": 1,
  "framework": "~0.0.0",
  "key": "letters",
  "module": "./index.ts",
  "schema": ["letters.letter"],
  "routes": [{ "name": "POST /letters", "action": "letters.letter.write", "writes": ["letters.letter"] }],
  "jobs": ["letters.letter.send"],
  "singletons": ["post"],
  "runsAs": { "role": "letters.system", "grants": ["letters.letter.read"] },
  "settings": { "type": "object", "properties": { "sender": { "type": "string", "default": "The office" } } }
}
```

```json title="plugins/letters/schema/letter.json"
{
  "format": 1,
  "id": "col_letters_letter",
  "name": "letters.letter",
  "plural": "letters",
  "scope": "workspace",
  "fields": [
    { "id": "fld_letters_text", "name": "text", "type": "string", "max": 200, "required": true, "personal": true }
  ]
}
```

```json title="plugins/letters/package.json"
{ "name": "letters", "version": "1.0.0", "type": "module" }
```

```ts title="access/writer.ts"
import { allow, defineRole } from "@unpublished/sdk";

export const writer = defineRole("writer", { grants: [allow(["letters.letter.write", "letters.letter.read"])] });
```

- **A job of a plugin always runs with the role of the plugin,** whoever has caused it. It takes no `runsAs`.
- **The record in its input is looked up first,** for the person and for the plugin. So the role above also has `letters.letter.read`.
- **Only the plugin itself can start it.** The code of the app cannot, and a plugin cannot start a job of the app.

All the rest is as for [every job](../core/jobs.md): tries, `writes`, and what `run` gets.

## Follow something in the app

A plugin cannot listen to [events](../core/events.md) yet, and has no jobs at fixed times. The app can: a job of its own that runs an action of the plugin.

## Related

- [Write a plugin](./writing.md) · [Test a plugin](./testing.md)

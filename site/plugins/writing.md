# Write a plugin

Write one for what several apps need. For one app alone, a folder in `features/` does the same with less.

This one is a board: people put up a notice, and it goes down by itself after its last day. It has four files.

```json title="plugins/board/package.json"
{ "name": "board", "version": "1.0.0", "type": "module" }
```

```json title="plugins/board/plugin.manifest.json"
{
  "format": 1,
  "framework": "~0.0.0",
  "key": "board",
  "module": "./index.ts",
  "schema": ["board.notice"],
  "routes": [{ "name": "GET /board" }],
  "runsAs": { "role": "board.system", "grants": ["board.notice.read"] }
}
```

```json title="plugins/board/schema/notice.json"
{
  "format": 1,
  "id": "col_board_notice",
  "name": "board.notice",
  "plural": "notices",
  "scope": "workspace",
  "fields": [
    { "id": "fld_board_text", "name": "text", "type": "string", "max": 200, "required": true, "personal": true },
    { "id": "fld_board_until", "name": "until", "type": "date", "required": true, "personal": false }
  ]
}
```

```ts title="plugins/board/index.ts"
import { definePlugin, gte, route, today } from "@unpublished/sdk";

const board = route("GET /board", {
  async handle({ data }) {
    const notices = await data["board.notice"].find({ where: { until: gte(today()) }, sort: ["until"] });
    return notices.map(({ text, until }) => ({ text, until }));
  },
});

export default definePlugin({ key: "board", contributes: [board] });
```

In an app, [enable it](./using.md#add-one) and give a role the right to the notices:

```ts title="access/reader.ts"
import { allow, defineRole } from "@unpublished/sdk";

export const reader = defineRole("reader", {
  grants: [allow(["board.notice.read", "board.notice.create"])],
});
```

Now there are `GET /board`, and all the [addresses](../programs/rest.md) of a collection below `/api/v1/board/notices`. In code, it is `data["board.notice"]`.

## The key

`key` is the short name of the plugin: small letters, digits and hyphens, 64 characters at most. It stands in front of all that belongs to it:

| What           | Its name               |
| -------------- | ---------------------- |
| A collection   | `board.notice`         |
| An action      | `board.notice.archive` |
| A job          | `board.notice.send`    |
| A hook         | `board.no-shouting`    |
| Its role       | `board.system`         |
| An added field | `board_color`          |

The names of actions and jobs begin with one of its own collections. So a plugin needs a collection before it can have one of them. `core`, `sys` and `app` are taken.

## What it brings

Everything stands in `contributes`, and is written as in an app:

| Made with                                               | In the manifest                                                       |
| ------------------------------------------------------- | --------------------------------------------------------------------- |
| [`route`](../core/routes.md)                            | `"routes": [{ "name": "GET /board" }]`, see below                     |
| [`defineAction`](../core/actions.md)                    | `"actions": ["board.notice.archive"]`                                 |
| [`defineHook`](./hooks-and-jobs.md)                     | `"hooks": [{ "id": "board.no-shouting", "on": "…", "at": "before" }]` |
| [`job`](./hooks-and-jobs.md#a-job)                      | `"jobs": ["board.notice.send"]`                                       |
| [`on`](./hooks-and-jobs.md#follow-something-in-the-app) | `"follows": ["invoice.updated"]`, the events of all of them           |
| [`service`](../core/services.md)                        | `"services": ["texts"]`                                               |
| [`singleton`](../core/clients-and-secrets.md)           | `"singletons": ["post"]`                                              |

**The manifest and the code have to say the same.** The manifest is what people read before they enable a plugin, and no code runs for that. If something stands only in one of the two, the app does not start: `plugin.manifest_mismatch`, which names it.

For a route, the manifest repeats what matters for the rights: `from`, `who`, `runsAs`, `action`, `writes`, `calls` and `emits`, if the route has them:

```json
{ "routes": [{ "name": "POST /letters", "action": "letters.letter.write", "writes": ["letters.letter"] }] }
```

**No plugin can change what `data` gives to others.** It always gives what is stored. If yours has something else to give, such as a text in another language, it gives that only to whoever asks it, for example at an address of its own.

**Services and singletons are private.** The app and other plugins cannot use them, also if they import them.

## The manifest

| Name                   | Needed | What it is                                                                  |
| ---------------------- | ------ | --------------------------------------------------------------------------- |
| `format`               | yes    | `1`                                                                         |
| `framework`            | yes    | For which framework, such as `"~0.0.0"` or `"^1.2.0"`                       |
| `key`                  | yes    | See [above](#the-key)                                                       |
| `module`               | yes    | The file with the code, such as `"./index.ts"`                              |
| `schema`               |        | The names of its collections. Their files are in `schema/`                  |
| `extends`              |        | The fields that it adds to collections of others, see [below](#add-a-field) |
| `routes`, `actions`, … |        | See [above](#what-it-brings)                                                |
| `runsAs`               |        | Its role, and [what that may do](./rights.md)                               |
| `settings`             |        | What the app can set, see [below](#settings)                                |
| `provides`, `requires` |        | [Services by a common name](./capabilities.md)                              |
| `answers`              |        | For a plugin that speaks a protocol, as REST does                           |

A plugin that somebody installs from a registry has to bring JavaScript: Node.js runs no TypeScript below `node_modules/`. A folder in your app can be TypeScript, because the link leads out of there.

## Settings

```json
{
  "settings": {
    "type": "object",
    "properties": {
      "most": { "type": "integer", "minimum": 1, "default": 3 },
      "key": { "type": "string", "secret": true }
    },
    "required": ["key"]
  }
}
```

In the code, `settings` stands beside `data`: `settings.get<number>("most")`. A secret is not a text but a `Secret`, so that nobody prints it by mistake: `settings.get<Secret>("key").reveal()`.

The types are `string`, `integer`, `number`, `boolean` and `array`. The app checks each value before any code of the plugin runs.

## Add a field

A plugin can add fields to a collection of the app. The file names the collection in `extends`:

```json title="plugins/labels/schema/invoice.json"
{
  "format": 1,
  "extends": "invoice",
  "fields": [{ "id": "fld_labels_color", "name": "color", "type": "string", "max": 20, "personal": false }]
}
```

```json title="plugins/labels/plugin.manifest.json"
{
  "format": 1,
  "framework": "~0.0.0",
  "key": "labels",
  "module": "./index.ts",
  "extends": { "invoice": ["color"] }
}
```

```json title="plugins/labels/package.json"
{ "name": "labels", "version": "1.0.0", "type": "module" }
```

```ts title="plugins/labels/index.ts"
import { definePlugin } from "@unpublished/sdk";

export default definePlugin({ key: "labels" });
```

Everywhere, the field is called `labels_color`. **Nobody sees it until a role names it,** also not somebody who may read all fields of an invoice:

```ts title="access/painter.ts"
import { allow, defineRole } from "@unpublished/sdk";

export const painter = defineRole("painter", {
  grants: [allow(["invoice.read", "invoice.update"], { fields: ["customer", "labels_color"] })],
});
```

An added field cannot be `required`. All plugins together can add 20 to one collection. If the app says `"extendable": false` in its schema, nobody can. What only your plugin may change belongs into a collection of its own.

## Start and stop

```ts
export default definePlugin({
  key: "board",
  contributes: [board],
  async start({ settings }) {},
  async stop() {},
});
```

`start` has 10 seconds, and the app answers nobody before it is over. It gets no records, because nobody asks. For a connection to another program, a [`singleton`](../core/clients-and-secrets.md) is mostly better: it is made at the first use, and closed when the app stops.

## Errors

| `code`                      | When                                                                |
| --------------------------- | ------------------------------------------------------------------- |
| `plugin.invalid_manifest`   | Something in the manifest is wrong. The message has the place       |
| `plugin.wrong_framework`    | The plugin is made for another version of the framework             |
| `plugin.manifest_mismatch`  | The code and the manifest differ                                    |
| `plugin.duplicate_key`      | Two plugins of an app have one key                                  |
| `plugin.load_failed`        | The file with the code cannot be loaded, or has no `export default` |
| `plugin.start_failed`       | `start` threw an error, or took more than 10 seconds                |
| `plugin.undeclared_setting` | The code asks for a setting that the manifest does not have         |
| `schema.wrong_owner`        | The name of a collection does not begin with the key                |

## Related

- [What a plugin may do](./rights.md) · [Hooks and jobs of a plugin](./hooks-and-jobs.md) · [Test a plugin](./testing.md)

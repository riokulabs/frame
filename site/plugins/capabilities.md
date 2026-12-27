# Services by a common name

Two plugins can do the same job in different ways, and a third one uses whichever the app has chosen. Neither knows the other. They share a name, called a **capability**, such as `text.greeting`.

Your app has one already: `core.auth`, for passwords and accounts. `@unpublished/auth-better` provides it, and `providers` in `app.config.json` chooses it.

> **It reaches less far than it sounds.** Today, a plugin can use another one in its `start`, and in a service that it provides itself. In a route, an action, a hook or a job, it cannot yet. For most plugins, this page can wait.

## Describe it

What it takes and what it gives is plain data, as in JSON. This file is for TypeScript alone:

```ts title="plugins/greeting.ts"
declare module "@unpublished/contracts" {
  interface Capabilities {
    "text.greeting": {
      greet: { input: { name: string }; output: { text: string } };
    };
  }
}

export {};
```

## Provide it

```ts title="plugins/hello/index.ts"
import { definePlugin } from "@unpublished/sdk";

export default definePlugin({
  key: "hello",
  provides: { "text.greeting": "1.0.0" },
  services: {
    "text.greeting": {
      async greet(_ctx, { name }) {
        return { text: `Hi ${name}!` };
      },
    },
  },
});
```

```json title="plugins/hello/plugin.manifest.json"
{
  "format": 1,
  "framework": "~0.0.0",
  "key": "hello",
  "module": "./index.ts",
  "provides": { "text.greeting": "1.0.0" }
}
```

```json title="plugins/hello/package.json"
{ "name": "hello", "version": "1.0.0", "type": "module" }
```

`1.0.0` is the version of the capability, and not of the plugin. Raise the first number if somebody who uses it has to change something.

## Use it

```ts title="plugins/welcome/index.ts"
import { definePlugin } from "@unpublished/sdk";

export default definePlugin({
  key: "welcome",
  requires: { "text.greeting": "^1.0" },
  async start({ use }) {
    const { text } = await use("text.greeting").greet({ name: "Ana" });
    console.log(text);
  },
});
```

```json title="plugins/welcome/plugin.manifest.json"
{
  "format": 1,
  "framework": "~0.0.0",
  "key": "welcome",
  "module": "./index.ts",
  "requires": { "text.greeting": "^1.0" }
}
```

```json title="plugins/welcome/package.json"
{ "name": "welcome", "version": "1.0.0", "type": "module" }
```

`^1.0` means every version from 1.0 on, but not 2.0. The plugin that provides it starts first.

## Choose one

With one plugin that provides `text.greeting`, there is nothing to choose. With two, the app has to:

```json
{ "providers": { "text.greeting": "hello" } }
```

To swap it, change this line, run `npx fw-dev resolve`, and commit `plugins.lock.json`. No code changes. `core.auth` has to be chosen always, also if there is only one.

## Errors

| `code`                           | When                                                                   |
| -------------------------------- | ---------------------------------------------------------------------- |
| `plugin.missing_capability`      | No enabled plugin provides what another one needs                      |
| `plugin.several_providers`       | Several do, and `providers` chooses none                               |
| `plugin.incompatible_capability` | The version does not fit the range                                     |
| `plugin.invalid_choice`          | `providers` names a plugin that does not provide it, or is not enabled |
| `plugin.circular_need`           | Two plugins need each other                                            |
| `plugin.undeclared_capability`   | The code uses one that is not in `requires`                            |

## Related

- [Services](../core/services.md): code that your own app shares
- [Write a plugin](./writing.md)

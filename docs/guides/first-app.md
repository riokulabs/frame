<!-- A test runs the commands on this page, so review a change here like code. -->

# A first app with plugins

> **There are newer pages about this:** [Services by a common name](../../site/plugins/capabilities.md) and [Write a plugin](../../site/plugins/writing.md).

You build a small app with three plugins. Two of them offer the same service, a greeting, and the third one uses it. Then you swap one for
the other: you change one line of the app's configuration and lock the app again. No code changes. At the end, the app runs until you stop it.

Everything on this page works today. A test follows it from top to bottom, so it stays true.

## What does not work yet

- **You cannot install the framework.** Its packages are not published, so this works only inside a clone of this repository. The names that begin with
  `@unpublished/` will change. The first release comes after [step 6](../roadmap.md).
- **The command line is young.** This page uses a few small files of your own instead, which show what happens. Inside the clone, `npx fw-dev resolve` locks an app as `lock.ts` does, and `npx fw-dev --help` names the other commands. The plan for it: [project and command line](../branches/13-developer-experience/project-and-command-line.md).
- **The app on this page has no data, no sign-in and no API.** It shows how a plugin offers a service and uses one. [Start the help desk](../../tests/support/first-start/README.md) shows an app that has all three.
- **There is no license.** You may read the code, but not use it ([README](../../README.md)).

## Before you begin

You need git and Node.js 26.15.1 or a later 26.x. Get the framework, build it, and make a folder for your app inside the clone:

```sh
git clone https://github.com/riokulabs/frame.git
cd frame
npx --yes pnpm@12.29.0 install
node --run build
mkdir my-app
cd my-app
```

The build prints nothing when it worked.

Your folder stands inside the clone, so the repository's own `node --run check` fails while it is there. Move the folder away before you run that.

All files below go in `my-app`, and all commands run there. You also find them in [`tests/fixtures/guide/`](../../tests/fixtures/guide).

## 1. Say what the service is

Plugins do not know each other. They share the description of a service, called a **capability**. This one has the name `text.greeting` and one method.

`greeting.ts`:

```ts
declare module "@unpublished/contracts" {
  interface Capabilities {
    "text.greeting": {
      greet: { input: { name: string }; output: { text: string } };
    };
  }
}

export {};
```

This file is only for TypeScript, for example in your editor. No command on this page uses it, and Node.js never runs it. It names
`@unpublished/contracts`, the package behind `@unpublished/sdk`, from which the plugins below import.

## 2. Write two plugins that offer it

A plugin is a package with a manifest and code. The manifest is plain data, so the framework knows what a plugin offers before any of its code runs.

`plugins/hello-short/package.json`:

```json
{
  "name": "hello-short",
  "version": "1.0.0",
  "type": "module"
}
```

`plugins/hello-short/plugin.manifest.json`:

```json
{
  "format": 1,
  "framework": "~0.0.0",
  "key": "hello-short",
  "module": "./index.ts",
  "provides": { "text.greeting": "1.0.0" }
}
```

`framework` says for which versions of the framework the plugin is made. In an app with another version, nothing starts, and the error names the plugin with both versions.

`plugins/hello-short/index.ts`:

```ts
import { definePlugin } from "@unpublished/sdk";

export default definePlugin({
  key: "hello-short",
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

`provides` stands in both places and has to be the same. `1.0.0` is the version of the service, not of the plugin. `format` is the version of the manifest's own
form, and so far there is only 1.

The second plugin differs only in its name and its text.

`plugins/hello-long/package.json`:

```json
{
  "name": "hello-long",
  "version": "1.0.0",
  "type": "module"
}
```

`plugins/hello-long/plugin.manifest.json`:

```json
{
  "format": 1,
  "framework": "~0.0.0",
  "key": "hello-long",
  "module": "./index.ts",
  "provides": { "text.greeting": "1.0.0" }
}
```

`plugins/hello-long/index.ts`:

```ts
import { definePlugin } from "@unpublished/sdk";

export default definePlugin({
  key: "hello-long",
  provides: { "text.greeting": "1.0.0" },
  services: {
    "text.greeting": {
      async greet(_ctx, { name }) {
        return { text: `Good morning, ${name}. It is nice to see you.` };
      },
    },
  },
});
```

## 3. Write a plugin that uses it

`welcome` needs `text.greeting`, and does not say from whom. It also takes two settings: the name of the guest, which the app has to give, and a farewell, which has a default.

`plugins/welcome/package.json`:

```json
{
  "name": "welcome",
  "version": "1.0.0",
  "type": "module"
}
```

`plugins/welcome/plugin.manifest.json`:

```json
{
  "format": 1,
  "framework": "~0.0.0",
  "key": "welcome",
  "module": "./index.ts",
  "requires": { "text.greeting": "^1.0" },
  "settings": {
    "type": "object",
    "properties": {
      "guest": { "type": "string", "minLength": 1 },
      "farewell": { "type": "string", "default": "Goodbye!" }
    },
    "required": ["guest"]
  }
}
```

`plugins/welcome/index.ts`:

```ts
import { definePlugin } from "@unpublished/sdk";

export default definePlugin({
  key: "welcome",
  requires: { "text.greeting": "^1.0" },
  async start(ctx) {
    const guest = ctx.settings.get<string>("guest");
    const { text } = await ctx.use("text.greeting").greet({ name: guest });
    console.log(text);
  },
  stop(ctx) {
    console.log(ctx.settings.get<string>("farewell"));
  },
});
```

`^1.0` means any version of the service from 1.0 on, but not 2.0. `start` runs when the app starts, and `stop` when it stops.

## 4. Put the app together

`package.json`:

```json
{
  "name": "my-app",
  "private": true,
  "type": "module",
  "dependencies": {
    "hello-long": "file:./plugins/hello-long",
    "hello-short": "file:./plugins/hello-short",
    "welcome": "file:./plugins/welcome"
  }
}
```

The configuration names the plugins, says which one gives the greeting, and holds the settings. It is data too, and never runs.

`app.config.json`:

```json
{
  "app": "my-app",
  "plugins": ["hello-short", "hello-long", "welcome"],
  "providers": { "text.greeting": "hello-short" },
  "settings": { "welcome": { "guest": "Ana" } }
}
```

`plugins` and `providers` hold the names of packages, and `settings` holds the `key` of each plugin's manifest. Here both are the same word.

The three plugins are your own. Enable one of somebody else [only if you trust its author](./plugin-rights.md#whom-you-have-to-trust): its code can do all that your app can.

Without the line `providers`, the app would not load: two plugins offer the greeting, and the framework does not choose one for you.

Two small files lock the app and start it. `inWords` gives a problem as a text: its code, what is wrong, its place and a way to fix it.

`lock.ts`:

```ts
import { inWords, lockApp } from "@unpublished/kernel";

const outcome = await lockApp(import.meta.dirname);
if (outcome.ok) {
  console.log("The app is locked.");
  for (const { text } of outcome.differences) {
    console.log(text);
  }
} else {
  process.stderr.write(outcome.problems.map(inWords).join(""));
  process.exit(1);
}
```

`start.ts`:

```ts
import { inWords, startApp } from "@unpublished/kernel";
import { prepareApp } from "@unpublished/runtime";

const prepared = await prepareApp(import.meta.dirname);
if (!prepared.ok) {
  process.stderr.write(prepared.problems.map(inWords).join(""));
  process.exit(1);
}

const run = startApp(prepared.value.app);
if (await run.running) {
  console.log("The app is running.");
}
run.stop();
const problems = await run.ended;
process.stderr.write(problems.map(inWords).join(""));
process.exit(problems.length === 0 ? 0 : 1);
```

## 5. Lock it and start it

Install the plugins:

```sh
npm install
```

An app only loads if it is what its **lock file** records: the same plugins, versions and choices. So lock it first. This writes `plugins.lock.json`. In
an app of your own, you commit it with your code.

```sh
node lock.ts
```

```text
The app is locked.
```

One file is left, and it says that this is the computer of a developer. Without it, an app counts as one in production, and there it only starts with a key, an
address and a host of its own. The file belongs to your computer, so keep it out of Git.

`.env`:

```ini
APP__CORE__ENVIRONMENT=development
```

Now start it:

```sh
node start.ts
```

```text
Hi Ana!
The app is running.
Goodbye!
```

`Ana` comes from the configuration, and `Goodbye!` is the default. A setting can have another value on another computer, without a change to the app. The lock file does not hold the values of settings.
The next command is for the shell of Linux and macOS. In PowerShell, first set the variable with `$env:APP__WELCOME__GUEST = "Ben"`, and take it away afterwards with
`Remove-Item Env:APP__WELCOME__GUEST`.

```sh
APP__WELCOME__GUEST=Ben node start.ts
```

```text
Hi Ben!
The app is running.
Goodbye!
```

## 6. Swap the plugin

Change one line, the one below `providers`. No code changes.

`app.config.json`:

```json
{
  "app": "my-app",
  "plugins": ["hello-short", "hello-long", "welcome"],
  "providers": { "text.greeting": "hello-long" },
  "settings": { "welcome": { "guest": "Ana" } }
}
```

Start it again:

```sh
node start.ts
```

```text
error app.lock_mismatch
  The app is not what its lock file records.
  text.greeting moved from hello-short to hello-long
  Where: plugins.lock.json
  Fix: if you want this, lock the app and commit the file. Otherwise install what it records.
```

The app is refused, and no code of a plugin has run. So nobody swaps a plugin by accident. You want this change, so lock the app again:

```sh
node lock.ts
```

```text
The app is locked.
text.greeting moved from hello-short to hello-long
```

In `plugins.lock.json`, one line is another now, so whoever reviews your change sees it:

```diff
-      "provider": "hello-short",
+      "provider": "hello-long",
```

```sh
node start.ts
```

```text
Good morning, Ana. It is nice to see you.
The app is running.
Goodbye!
```

`welcome` did not change, and does not know that it got another greeting.

## 7. See what a mistake looks like

Take the settings out:

`app.config.json`:

```json
{
  "app": "my-app",
  "plugins": ["hello-short", "hello-long", "welcome"],
  "providers": { "text.greeting": "hello-long" }
}
```

```sh
node start.ts
```

```text
error settings.missing
  welcome needs the setting "guest", and it has no value.
  Where: app.config.json: settings["welcome"]["guest"]
  Fix: write it there, or in the variable APP__WELCOME__GUEST.
```

Again no code of a plugin has run. Put the line back:

`app.config.json`:

```json
{
  "app": "my-app",
  "plugins": ["hello-short", "hello-long", "welcome"],
  "providers": { "text.greeting": "hello-long" },
  "settings": { "welcome": { "guest": "Ana" } }
}
```

## 8. Keep it running

`start.ts` stops the app at once, so that each step above ends by itself. A real app runs until somebody stops it. `runApp` does that: it is the whole program, and
also prints what is wrong.

`run.ts`:

```ts
import { runApp } from "@unpublished/runtime";

await runApp(import.meta.dirname);
```

Start it, and press Ctrl+C when it says that it is running:

```sh
node run.ts
```

```text
This app runs in development. It answers only this computer, and only through this link:
  http://localhost:3000/.try/...
Good morning, Ana. It is nice to see you.
my-app is running at http://localhost:3000, after 0.4 seconds
Goodbye!
```

The app now listens. How long the start took differs each time. Your link has a long secret in place of the dots, and it is another one at each start. Keep it to yourself, because it opens the app. There is nothing to see behind it,
because this app has no API: every address answers that it does not exist. Is another program using the port 3000? Then write `APP__CORE__PORT=3001` in `.env`.

The app stopped its plugins before it ended. It does the same when a server asks it to end with the signal `SIGTERM`. A plugin has 5 seconds to stop, and all of them together 40. If you
press Ctrl+C a second time, the app ends at once.

## Where to read on

| What                                  | Where                                                       |
| ------------------------------------- | ----------------------------------------------------------- |
| The next page: data of your own       | [Describe your data](./describe-your-data.md)               |
| What a plugin may do in your app      | [Write a plugin and say what it may do](./plugin-rights.md) |
| Choosing between plugins              | [S-001](../specs/S-001-one-provider-for-each-capability.md) |
| Loading an app, and what can go wrong | [S-011](../specs/S-011-load-an-app.md)                      |
| Settings and secrets                  | [S-012](../specs/S-012-settings-and-secrets.md)             |
| The lock file                         | [S-013](../specs/S-013-lock-what-was-resolved.md)           |
| Starting and stopping                 | [S-014](../specs/S-014-start-and-stop-plugins.md)           |

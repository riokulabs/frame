# Capabilities and plugins

Every plugin provides or consumes capabilities, so a fork can replace the original. A fork keeps the plugin key, so names and data stay the same. The package name and version stand in `package.json`. [RFC 8](../../rfcs/0008-capabilities-and-the-resolver.md) and [RFC 9](../../rfcs/0009-loading-an-app.md) have the exact form.

```ts
export default definePlugin({
  key: "drafts",
  provides: { "content.drafts": "1.2.0" },
  requires: { "core.data": "^1.0.0" },
  optional: { "core.search": "^1.0.0" },
});
```

## Rules

- Applications require a capability such as `content.drafts@^1`, never a package name.
- Each capability has a contract test suite. A fork is compatible when it passes.
- If two plugins provide the same capability, the application must choose one in its configuration. Load order never decides.
- Missing or incompatible capabilities fail the build with an error that names the fix. Startup refuses plugins that differ from the lock file.

## What plugins cannot replace

The kernel, schema compiler, `data` package and access enforcement stay in the core. Plugins can supply policies, but cannot bypass their evaluation through the public API.

Plugins run in process and are trusted code. Declared capabilities document and check what they use, but they are not a security sandbox. Plugin interfaces stay asynchronous and serializable where practical, so sandboxing remains possible later.

## Applications

An application is a preset: required capabilities, default plugins, schemas, actions and admin screens. The three test applications (an equipment inventory, a rental desk and ticketing) use only public interfaces. If one needs a private hook, the framework interface is wrong.

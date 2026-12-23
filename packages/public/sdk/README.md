# sdk

What the code of an app or a plugin is written with: `defineAction`, `definePlugin`, `defineHook`, the access rules, the helpers for fields, exact amounts, and the types that go with them.

A plugin imports nothing else of the framework, apart from the packages of the capabilities that it provides or uses. To add a capability of your own, say what it does in `Capabilities`:

```ts
declare module "@unpublished/sdk" {
  interface Capabilities {
    "notify.email": { send: { input: { to: string; subject: string }; output: { id: string } } };
  }
}
```

Each name is written out in `src/index.ts`. What only the framework itself needs is left out on purpose.

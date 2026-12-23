# RFC 8: Capabilities and the resolver
Status: accepted
Stories: S-001.1 to S-001.5
Decisions used: FND-04, FND-08, FND-09, FND-10, FND-17, FND-18, TRU-13, CON-16, DEV-01
Decisions added or changed: none
## Summary
Plugins state in their manifests which capabilities they provide and need. The **resolver** reads the manifests, never the code, and
settles one provider for each capability, or lists every problem. **Connecting** then lets each plugin call the providers that were
settled, and only those that it said it needs.

`@scope` stands in for the final package scope. `@scope/sdk` does not exist yet: see "Left out".
## Example
**The contract** is a package of types. It adds the capability's name and interface to `Capabilities`. Its own version, here 1.2.0, is
the version of the contract.

```ts
export interface Notify {
  send(mail: { to: string; template: string; key: string }): Promise<{ id: string }>;
}
declare module "@scope/sdk" {
  interface Capabilities { "comm.notify": Notify }
}
```

**The provider,** package `mail-a`. Its manifest holds `"provides": { "comm.notify": "1.2.0" }`.

```ts
export default definePlugin({
  key: "mail-a",
  provides: { "comm.notify": "1.2.0" },
  services: {
    "comm.notify": {
      async send(ctx, mail) { return { id: mail.key }; },
    },
  },
});
```

**The user,** package `survey`. Its manifest holds `"requires": { "comm.notify": "^1.0" }`. Its code calls:

```ts
await ctx.use("comm.notify").send({ to, template: "csat.invite", key });
```

**The app** enables a second provider, `mail-b` 1.3.0, and has not chosen:

```ts
export default defineApp({ plugins: ["mail-a", "mail-b", "survey"], providers: {} });
```

```
error plugin.several_providers
  comm.notify has 2 providers, and none is chosen.
  Providers: mail-a 1.2.0, mail-b 1.3.0
  Needed by: survey ^1.0
  Where: app.config.ts, providers["comm.notify"]
  Fix: choose one of the providers.
```

With `providers: { "comm.notify": "mail-b" }` it resolves, and `survey` reaches `mail-b`. No code has changed.
## Rules
### Declaring
1. A contract package declares a capability by adding its name and interface to `Capabilities`. `ctx.use(name)` then has that interface as its type.
2. Resolving never asks whether a capability, or its version, was declared.
### Reading the manifests
3. A plugin is known by its package name, as written in `plugins`. The choice, the result and all errors use that name.
4. A name that stands twice in `plugins` counts once.
5. `readManifests` reads `plugin.manifest.json` in the root folder of each package. It finds the package from the app's folder, as Node.js does.
6. Reading and resolving never load a plugin's code.
7. A package that is not found, or whose manifest cannot be read as JSON, gives a `plugin.invalid_manifest` without a capability and with empty lists.
8. A manifest that is not an object, whose `format` is not 1, or whose `provides` or `requires` is not an object, gives the same.
9. One run reports every problem of rules 7 and 8.
10. While there is such a problem, no capability is resolved, and no other problem is reported: it could be a result of this one.
11. A manifest without `provides` provides nothing, and one without `requires` needs nothing.
### Resolving
12. `resolve` uses only its input. It reads no file and writes none.
13. It checks every capability that stands in a manifest's `provides` or `requires`, or in the app's `providers`.
14. A provided version is valid when `semver.valid(value) === value`. So `1.2.0` is, and `^1.0`, `1.2`, `v1.2.0` and `1.2.0+b1` are not.
15. A need is valid when `semver.validRange(value)` is not `null`. So `^1.0` and `*` are, and `latest` is not.
16. A version fits a need when `semver.satisfies(version, range)` is true, without options.
17. A chosen plugin that is enabled and provides the capability is its provider.
18. Without a choice, the only provider is the provider.
19. For one capability, only the first line that applies is reported:

    | # | Code | Applies when |
    | --- | --- | --- |
    | 1 | `plugin.invalid_manifest` | A provided version or a need of this capability is not valid |
    | 2 | `plugin.invalid_choice` | The chosen plugin is not enabled, or does not provide it |
    | 3 | `plugin.missing_capability` | No enabled plugin provides it |
    | 4 | `plugin.several_providers` | More than one provides it, and none is chosen |
    | 5 | `plugin.incompatible_capability` | The provider's version does not fit every need |
20. One run reports the problems of all capabilities.
21. With any problem, the outcome holds no resolution.
22. The outcome does not depend on the order of `plugins`: every list in it is sorted by capability, then by plugin, then by field, comparing with `<`.
### What a problem says
23. `providers` lists every enabled plugin that provides the capability in a valid version. `misfits` names the plugins whose need that version does not fit.
24. `needs` lists every plugin with a valid need of the capability, with its range.
25. `invalid` lists every value that rule 14 or 15 refuses.
26. `solvedBy` lists the providers that fit every need. It is filled only for `plugin.incompatible_capability`.
27. `message`, `where` and `fix` say what the table under "Errors" asks for.
### Connecting
28. `ctx.use(name)` gives the service of the provider that the resolution names.
29. Each call passes the provider's own context first, then the caller's arguments. The caller's context is never passed on.
30. What the provider's method returns or throws reaches the caller unchanged.
31. `ctx.use(name)` throws `plugin.undeclared_capability` when the calling plugin's `requires` does not hold that name. No provider's code has run then.
32. Wherever a capability's name is looked up, only an own entry counts, never something that every JavaScript object has. So `ctx.use("constructor")` is
    refused by rule 31.
33. `connect` throws `plugin.invalid_manifest` when the provider's code has no service for a capability that it was settled for.
34. `connect` calls no method of a service.
### Where it lives
35. The types and error codes are in `contracts`. `readManifests`, `resolve` and `connect` are in `kernel`.
## Tables and types
No tables. In `contracts`:

```ts
export interface Capabilities {}
export type CapabilityName = keyof Capabilities & string;

export interface PluginContext {
  use<N extends CapabilityName>(name: N): Capabilities[N];
}
export type Service<C> = {
  [M in keyof C]: C[M] extends (...args: infer A) => infer R ? (ctx: PluginContext, ...args: A) => R : never;
};
export interface PluginCode {
  services?: { [N in CapabilityName]?: Service<Capabilities[N]> };
}

export interface PluginManifest {            // only what this RFC reads
  format: 1;
  provides?: Record<string, string>;         // capability: exact version
  requires?: Record<string, string>;         // capability: range
}
export interface AppPlugins {
  plugins: readonly string[];
  providers?: Record<string, string>;        // capability: package name
}

export interface Resolution {
  capabilities: { name: string; provider: string; version: string }[];
  needs: { capability: string; plugin: string; range: string }[];
}
export type ResolveCode =
  | "plugin.invalid_manifest" | "plugin.invalid_choice" | "plugin.missing_capability"
  | "plugin.several_providers" | "plugin.incompatible_capability";
export interface ResolveProblem {
  code: ResolveCode;
  capability?: string;                       // absent only for rules 7 and 8
  chosen?: string;
  providers: { plugin: string; version: string; misfits: string[] }[];
  needs: { plugin: string; range: string }[];
  invalid: { plugin: string; field: "provides" | "requires"; value: unknown }[];
  solvedBy: string[];
  message: string;
  where: string[];
  fix: string;
}
export type ResolveOutcome = { ok: true; resolution: Resolution } | { ok: false; problems: ResolveProblem[] };

export class PluginError extends Error {     // thrown by connect and by ctx.use
  readonly code: "plugin.undeclared_capability" | "plugin.invalid_manifest";
  readonly fix: string;
}
```

In `kernel`:

```ts
export function readManifests(appFolder: string, app: AppPlugins): Promise<
  { ok: true; manifests: ReadonlyMap<string, PluginManifest> } | { ok: false; problems: ResolveProblem[] }>;
export function resolve(app: AppPlugins, manifests: ReadonlyMap<string, PluginManifest>): ResolveOutcome;
export function connect(resolution: Resolution, code: ReadonlyMap<string, PluginCode>): (plugin: string) => PluginContext;
```

`kernel` gets one package from outside, `semver`. It is npm's own reader of versions and needs no other package.
## Errors
`message` has up to three parts: what is wrong, the providers, and the needs. `N` is the capability.
- **Providers:** each with its version, and "does not fit" with the names in `misfits`. Without any: "No enabled plugin provides it."
- **Needs:** each plugin with its range. Without any: "No plugin needs it."

| Code | What is wrong | Other parts | `where` | `fix` |
| --- | --- | --- | --- | --- |
| `plugin.invalid_manifest`, for a value | Each plugin, `N` and the value as JSON | None | The entry in each manifest | Write an exact version under `provides`, a range under `requires` |
| The same, for rules 7 and 8 | The plugin, and what could not be read | None | The manifest, or `plugins` if the package is not found | Install the package, or correct the manifest |
| `plugin.invalid_choice` | `N`, the choice, and whether it is not enabled or does not provide `N` | Both | `providers[N]` in the app's configuration | Choose one of the providers. Without any: there is no plugin to choose, so enable one |
| `plugin.missing_capability` | `N` has no provider | Both | The entry in each manifest that needs it | Enable a plugin that provides it, or disable those that need it, by name |
| `plugin.several_providers` | `N`, how many, none chosen | Both | `providers[N]` | Choose one of the providers |
| `plugin.incompatible_capability` | `N`, and the settled provider | Both | The entry in each manifest that it does not fit | With `solvedBy`: choose one of those. Without: one must change, the provider or the plugins that it does not fit |
| `plugin.undeclared_capability` | The calling plugin and `N` | None | Not a file: the call | Add the missing line under `requires`: `"N": "<range>"` |
| `plugin.invalid_manifest`, from `connect` | The provider, `N`, and that its code has no such service | None | Not a file: the code | Add the service, or take `N` out of `provides` |
## Security and tenancy
- **Who may do this:** whoever can change the app's files. Nothing here is reached by a request.
- **Plugins are trusted code.** Rules 31 and 32 catch mistakes, not attacks: code in the same process can get around them.
- **Rights:** the provider works with its own context (rule 29). It cannot use the rights of its caller, or lend its own.
- **Workspaces:** there are none yet. A provider gets a context with each call and none when it is loaded. When the context carries a
  workspace, a provider therefore has no older one to mix it up with.
- **Repeat, retry, two at once:** resolving changes nothing, so each run stands alone. A call is not repeated here.
- **A crash halfway** leaves nothing behind, because nothing is written.
- **Error texts** name plugins and versions of the app. They are for its developer, not for a reply to a request.
## What we did not choose, and why
| Alternative | Why not |
| --- | --- |
| Reading version ranges ourselves | It saves a package, but every difference from npm would be a fault, and the rules for versions such as `1.3.0-beta.1` are easy to get wrong |
| A provider is a function that is called once and returns the service | It would keep one context, so each call would need a second way to learn its workspace. RFC 5 already passes the context with every call of a hook or subscription, and this does the same. What a provider must open belongs in its `start` (FND-11) |
| Asking the plugin's code what it provides | It runs code of a plugin that may not even fit (FND-10) |
| The plugin's `key` as its name in the choice | A fork keeps the key, so the key cannot tell the two apart. The app already lists package names |
| Searching for versions that fit together | The package manager has already chosen one version of each plugin, so there is nothing to search |
| Stopping at the first problem | The developer would need one run for each fault |
| Refusing a capability that nobody declared | A manifest does not say where a contract is. A misspelled name still fails, as a missing capability |
## Left out
- **Named here because builders will meet it:** `@scope/sdk` later passes on these types with `export * from "@scope/contracts"`, and adds
  `definePlugin` and `defineApp`. Until then tests import from `contracts` and write manifests by hand.
- Known providers that are installed but not enabled. RFC 5 shows them in its example, and that stays the aim.
- `optional` needs, one provider with two major versions, and capabilities that the core supplies. The plugin in RFC 5 needs `core.jobs`, so it does not resolve yet.
- The lock file, the start order, circles of needs, and two plugins with the same key.
- Contract tests. Until they exist, a swap is not proven safe.
- Loading the app's configuration and the plugins' code, a command to resolve, and calls from the app's own code.
## How to test it
Expected results are written by hand. `resolve` and `connect` need only plain objects. Rules 5 to 9 need small packages in a temporary folder.

| Criteria | Rules | Test |
| --- | --- | --- |
| S-001.1 | 1, 2, 6, 14, 15, 28 to 34 | The call arrives with the provider's own context, and its answer returns. An undeclared call, and `constructor`, are refused and the provider was not called. A package that writes a file when loaded leaves no file |
| S-001.2 | 3, 4, 13, 17, 18, 22 | The example with each choice. The list in every order and with a name twice gives a deeply equal outcome |
| S-001.3 | 16, 19, 23 to 27 | No provider, too old, and chosen too old. With `alerts` needing `~1.2.0` beside `survey` needing `^1.3`, `solvedBy` is empty |
| S-001.4 | 19, 23, 27 | Two providers with a need, without one, and with one version that fits |
| S-001.5 | 9, 10, 19 to 27 | Each criterion as written. In rule 19, lines 1 and 2, 2 and 3, and 4 and 5 apply at once, and only the first is reported |
| Limits | 14 to 16 | `^1.2` with 1.2.0, 1.9.0, 2.0.0; `^0.3` with 0.3.5, 0.4.0 |

Types have a test too: a service without a method of its contract, or with a wrong result, must not compile.
## Changes
None.

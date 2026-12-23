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
  Where: app: providers["comm.notify"]
  Fix: choose one of the providers.
```

With `providers: { "comm.notify": "mail-b" }` it resolves, and `survey` reaches `mail-b`. No code has changed.
## Rules
### Declaring
1. A contract package declares a capability by adding its name and interface to `Capabilities`. `ctx.use(name)` then has that interface as its type.
2. A contract holds only methods, each of them required, with one signature and no type parameters.
3. Each method returns a promise.
4. Arguments and answers are plain data: text, numbers, booleans, `null`, lists and objects of these. A missing value is allowed. Functions, dates, maps and
   other live objects are not (TRU-13).
5. The type `Service` turns a method that breaks rule 2, 3 or 4 into `never`, so no provider of it compiles.
6. Resolving never asks whether a capability, or its version, was declared.
### Reading the manifests
7. A plugin is known by its package name, as written in `plugins`. The choice, the result and all errors use that name.
8. A name that stands twice in `plugins` counts once.
9. `readManifests` reads the file `plugin.manifest.json` beside the `package.json` that `findPackageJSON` of `node:module` gives for the package, seen from the
   app's folder. What the package lists under `exports` does not matter.
10. Reading and resolving never load a plugin's code.
11. A plugin whose manifest cannot be used gives one `plugin.invalid_manifest`, for the first of these that applies: the package is not found; there is no
    manifest that can be read; it is not JSON; it is not an object; its `format` is not 1; its `provides` is not an object; its `requires` is not an object.
12. In rule 11, a list and `null` are not objects.
13. One run reports every plugin of rule 11.
14. While there is one, no capability is resolved, and no other problem is reported: it could be a result of this one.
15. A manifest without `provides` provides nothing, and one without `requires` needs nothing.
### Resolving
16. `resolve` uses only its input. It reads no file and writes none.
17. A plugin in `plugins` for which `resolve` gets no manifest is reported as in rule 11, with rules 13 and 14.
18. A manifest of a plugin that is not in `plugins` is ignored.
19. `resolve` checks every capability that stands in `provides` or `requires` of an enabled plugin, or in the app's `providers`.
20. A provided version is valid when it is a text and `semver.valid(value) === value`. So `1.2.0` is, and `^1.0`, `1.2`, `v1.2.0`, `1.2.0+b1` and `null` are not.
21. A need is valid when it is a text and `semver.validRange(value)` is not `null`. So `^1.0` and `*` are, and `latest` is not.
22. A version fits a need when `semver.satisfies(version, range)` is true, without options.
23. A chosen plugin that is enabled and provides the capability is its provider.
24. Without a choice, the only provider is the provider.
25. For one capability, only the first line that applies is reported:

    | # | Code | Applies when |
    | --- | --- | --- |
    | 1 | `plugin.invalid_manifest` | A provided version or a need of this capability is not valid |
    | 2 | `plugin.invalid_choice` | The chosen plugin is not enabled, or does not provide it |
    | 3 | `plugin.missing_capability` | No enabled plugin provides it |
    | 4 | `plugin.several_providers` | More than one provides it, and none is chosen |
    | 5 | `plugin.incompatible_capability` | The provider's version does not fit every need |
26. One run reports the problems of all capabilities.
27. With any problem, the outcome holds no resolution.
28. The outcome does not depend on the order of `plugins`: every list in it is sorted by capability, then by plugin, then by field, comparing with `<`.
### What a problem says
29. `capability` is the capability. For rules 11 and 17 it is absent, `plugin` names the plugin instead, and all lists except `where` are empty.
30. `chosen` is the app's choice for the capability, whatever the code. It is absent when the app chose nothing.
31. `providers` lists every enabled plugin that provides the capability in a valid version. `misfits` names the plugins whose need that version does not fit.
32. `needs` lists every plugin with a valid need of the capability, with its range.
33. `invalid` lists every value that rule 20 or 21 refuses.
34. `solvedBy` lists the providers that fit every need. It is filled only for `plugin.incompatible_capability`.
35. `where` holds the exact texts of the table under "Errors".
36. `message` and `fix` say what that table asks for.
### Connecting
37. `ctx.use(name)` gives an object that stands for the service of the provider in the resolution.
38. That object has one method for each function that is an own entry of the provider's service, and nothing else: nothing inherited, and no `then`
    unless the service has it.
39. Each call passes the provider's own context first, then the caller's arguments. The caller's context is never passed on.
40. In a call, `this` is the provider's service.
41. What the provider's method returns or throws reaches the caller unchanged.
42. `ctx.use(name)` throws `plugin.undeclared_capability` when the resolution holds no need of that name for the calling plugin. No provider's code has run then.
43. So a plugin that the resolution does not know gets a context too, and every `use` of it is refused.
44. Wherever a capability's name is looked up, only an own entry counts, never something that every JavaScript object has. So `ctx.use("constructor")` is
    refused by rule 42.
45. `connect` throws `plugin.invalid_manifest` when the code of a settled provider is missing, or its service for that capability has no function of its own. An
    instance of a class is such a case: its methods are inherited.
46. `connect` calls no method of a service.
47. `connect` takes a resolution that `resolve` returned. What it does with one written by hand is not promised.
### Where it lives
48. The types and error codes are in `contracts`. `readManifests`, `resolve` and `connect` are in `kernel`.
## Tables and types
No tables. In `contracts`:

```ts
export interface Capabilities {}
export type CapabilityName = keyof Capabilities & string;

export interface PluginContext {
  use<N extends CapabilityName>(name: N): Capabilities[N];
}

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
type Plain<T> = T extends Json | undefined ? T
  : T extends (...args: never) => unknown ? never
  : T extends object ? { [K in keyof T]: Plain<T[K]> } : never;
type Method<F> = F extends (...args: infer A) => Promise<infer R>
  ? ((...args: A) => Promise<R>) extends F       // false for several signatures and for type parameters
    ? [A, R] extends [Plain<A>, Plain<R> | void] ? (ctx: PluginContext, ...args: A) => Promise<R> : never
    : never
  : never;
export type Service<C> = { [M in keyof C]-?: undefined extends C[M] ? never : Method<C[M]> };

export interface PluginCode {
  services?: { [N in CapabilityName]?: Service<Capabilities[N]> };
}

export interface PluginManifest {            // only what this RFC reads
  format: 1;
  provides?: Record<string, unknown>;        // capability: exact version, checked by resolve
  requires?: Record<string, unknown>;        // capability: range, checked by resolve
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
  capability?: string;                       // this one, or plugin (rule 29)
  plugin?: string;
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

`kernel` gets one package from outside, `semver`, because needs are read as npm reads them and Node.js has no reader of its own. It is npm's, and needs no other
package when it runs. Whoever maintains `kernel` owns it. It brings no types, so `@types/semver` is added for development.
## Errors
`message` has up to three parts: what is wrong, the providers, and the needs. `N` is the capability and `P` a plugin. In `where`, both stand as they are, so for
`comm.notify` the text is `app: providers["comm.notify"]`. `resolve` does not know the name of the app's file; a command that prints a problem may put it there.
- **Providers:** each with its version, and "does not fit" with the names in `misfits`. Without any: "No enabled plugin provides it."
- **Needs:** each plugin with its range. Without any: "No plugin needs it."

| Code | What is wrong | Other parts | `where` | `fix` |
| --- | --- | --- | --- | --- |
| `plugin.invalid_manifest`, for a value | Each plugin, `N` and the value as JSON | None | For each value `P: provides["N"]` or `P: requires["N"]` | Write an exact version under `provides`, a range under `requires` |
| The same, for rules 11 and 17 | `P`, and which line of rule 11 applies, or that no manifest was given | None | `app: plugins` if the package is not found or no manifest was given, otherwise `P: plugin.manifest.json` | Install the package, or correct the manifest |
| `plugin.invalid_choice` | `N`, the choice, and whether it is not enabled or does not provide `N` | Both | `app: providers["N"]` | Choose one of the providers. Without any: there is no plugin to choose, so enable one |
| `plugin.missing_capability` | `N` has no provider | Both | For each need `P: requires["N"]`. Rule 25 leaves no case without a need | Enable a plugin that provides it, or disable those that need it, by name |
| `plugin.several_providers` | `N`, how many, none chosen | Both | `app: providers["N"]` | Choose one of the providers |
| `plugin.incompatible_capability` | `N`, and the settled provider | Both | `P: requires["N"]` for each plugin that it does not fit | With `solvedBy`: choose one of those. Without: one must change, the provider or the plugins that it does not fit |
| `plugin.undeclared_capability` | The calling plugin and `N` | None | Not a file: the call | Add the missing line under `requires`: `"N": "<range>"` |
| `plugin.invalid_manifest`, from `connect` | The provider, `N`, and that its code has no such service | None | Not a file: the code | Add the service as an object with its methods, or take `N` out of `provides` |
## Security and tenancy
- **Who may do this:** whoever can change the app's files. Nothing here is reached by a request.
- **Plugins are trusted code.** Rules 42 to 44 catch mistakes, not attacks: code in the same process can get around them.
- **Rights:** the provider works with its own context (rule 39). It cannot use the rights of its caller, or lend its own.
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
| Letting contracts pass anything | A callback or a map works today and fails for every provider and user once a plugin runs in a process of its own. Loosening rule 4 later breaks nobody, tightening it does |
| Taking inherited methods too | A class would work, but it also brings names that are no part of the contract |
| Stopping at the first problem | The developer would need one run for each fault |
| Refusing a capability that nobody declared | A manifest does not say where a contract is. A misspelled name still fails, as a missing capability |
## Left out
- **Named here because builders will meet it:** `@scope/sdk` later passes on these types with `export * from "@scope/contracts"`, and adds
  `definePlugin` and `defineApp`. Until then tests import from `contracts` and write manifests by hand.
- Known providers that are installed but not enabled. RFC 5 shows them in its example, and that stays the aim.
- `optional` needs, one provider with two major versions, and capabilities that the core supplies. The plugin in RFC 5 needs `core.jobs`, so it does not resolve yet.
- The lock file, the start order, circles of needs, and two plugins with the same key.
- Streams and large files in a contract. They are not plain data, so the design of file storage has to say how they pass.
- Contract tests. Until they exist, a swap is not proven safe.
- Loading the app's configuration and the plugins' code, a command to resolve, and calls from the app's own code.
## How to test it
Expected results are written by hand. `resolve` needs only plain objects, and `connect` gets its resolution from it. Rules 9 to 13 need small packages in a
temporary folder. One of them lists only `"."` under `exports`.

| Criteria | Rules | Test |
| --- | --- | --- |
| S-001.1 | 1, 6, 10, 20, 21, 37 to 46 | The call arrives with the provider's own context, and its answer returns. An undeclared call, and `constructor`, are refused and the provider was not called. A package that writes a file when loaded leaves no file. A service that uses `this`, one that is a class instance, and `await ctx.use(...)` |
| S-001.2 | 7, 8, 19, 23, 24, 28, 30 | The example with each choice. The list in every order and with a name twice gives a deeply equal outcome |
| S-001.3 | 22, 25, 29 to 36 | No provider, too old, and chosen too old. With `alerts` needing `~1.2.0` beside `survey` needing `^1.3`, `solvedBy` is empty |
| S-001.4 | 25, 31, 36 | Two providers with a need, without one, and with one version that fits |
| S-001.5 | 11 to 15, 17, 18, 25 to 36 | Each criterion as written. In rule 25, lines 1 and 2, 2 and 3, and 4 and 5 apply at once, and only the first is reported. Each line of rule 11, and a plugin to which two apply |
| Limits | 20 to 22 | `^1.2` with 1.2.0, 1.9.0, 2.0.0; `^0.3` with 0.3.5, 0.4.0; `null` and a number as version and as range |
| Contracts | 2 to 5 | Must not compile: an optional method, two signatures, a type parameter, an answer without a promise, a callback, a map, a date; a service without a method, or with a wrong result |

## Changes
None.

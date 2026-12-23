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

**The contract** is a package of types. It adds the capability's name and its operations to `Capabilities`. Its own version, here 1.2.0, is
the version of the contract.

```ts
export interface Notify {
  send: { input: { to: string; template: string; key: string }; output: { id: string } };
}
declare module "@scope/sdk" {
  interface Capabilities {
    "comm.notify": Notify;
  }
}
```

**The provider,** package `mail-a`. Its manifest holds `"provides": { "comm.notify": "1.2.0" }`.

```ts
export default definePlugin({
  key: "mail-a",
  provides: { "comm.notify": "1.2.0" },
  services: {
    "comm.notify": {
      async send(ctx, mail) {
        return { id: mail.key };
      },
    },
  },
});
```

**The user,** package `survey`. Its manifest holds `"requires": { "comm.notify": "^1.0" }`. Its code calls:

```ts
await ctx.use("comm.notify").send({ to, template: "csat.invite", key });
```

**The app** enables a second provider, `mail-b` 1.3.0, and has not chosen:

```json
{ "app": "helpdesk", "plugins": ["mail-a", "mail-b", "survey"] }
```

```
error plugin.several_providers
  comm.notify has 2 providers, and none is chosen.
  Providers: mail-a 1.2.0, mail-b 1.3.0
  Needed by: survey ^1.0
  Where: app: providers["comm.notify"]
  Fix: choose one of the providers.
```

With `"providers": { "comm.notify": "mail-b" }` it resolves, and `survey` reaches `mail-b`. No code has changed.

## Rules

### Declaring

1. A contract package declares a capability by adding its name and its operations to `Capabilities`.
2. A capability's name has two or more parts, joined by dots. Each part starts with a letter from a to z and goes on with such letters, digits or hyphens. The
   name has at most 100 characters.
3. An operation is a pair of types: one `input`, which is an object and never a list, also not as one part of a union, and one `output`.
4. Both are plain data: text, numbers, booleans, `null`, lists and objects of these. Inside them a value may be missing (`undefined`). The output
   itself may not: an operation without an answer has the output `null` (TRU-13).
5. In `ctx.use(name)`, each operation is a method that takes the input and returns a promise of the output.
6. An operation that breaks rule 3 or 4 becomes `never`, for the caller and for the provider, so neither compiles. That holds for `any`, `unknown`, `object` and
   `{}` too, and for a function, a class, a date or a map at any depth, and for a field with the name `prototype`, by which a class is told.
7. Resolving never asks whether a capability, or its version, was declared.
### Reading the manifests

8. A plugin is known by its package name, as written in `plugins`. The choice, the result and all errors use that name.
9. A name that stands twice in `plugins` counts once.
10. `readManifests` reads the file `plugin.manifest.json` beside the `package.json` that `findPackageJSON` of `node:module` gives for the package, seen from
    a file in the app's folder: seen from the folder itself, Node.js would begin one folder higher. What the package lists under `exports` does not matter.
    A name that breaks RFC 9 rule 11 is not looked for, and its reason is `package_not_found`.
11. For each plugin it gives the content and the folder of the manifest, or the reason why there is none: `package_not_found`, `no_manifest` when the file cannot be read, `not_json`, or `name_twice` when a name stands
    twice in one object. It is read by the reader of RFC 9 rule 49; more than 20 levels count as `not_json`. It
    judges nothing else. A manifest that is no ordinary file, also a link, or that has more than 1 MiB counts as `no_manifest`. The folder of a package may be a link, because pnpm makes it so.
12. Reading and resolving never load a plugin's code.
### Checking the manifests

13. `resolve` uses only its input. It reads no file and writes none.
14. A plugin whose manifest cannot be used gives one `plugin.invalid_manifest`, for the first of these that applies:
    1. `resolve` got nothing for it, or the reason `package_not_found`. Only this one gives `plugin.not_installed` instead
    2. the reason `no_manifest`
    3. the reason `not_json` or `name_twice`
    4. the content is not an object
    5. `format` is not 1
    6. `provides` is there and is not an object
    7. `requires` is there and is not an object
    8. a name in `provides` or `requires` breaks rule 2
15. In rule 14, a list and `null` are not objects.
16. One run reports every plugin of rule 14.
17. While there is one, no capability is resolved, and no other problem is reported: it could be a result of this one.
18. A manifest of a plugin that is not in `plugins` is ignored.
### Resolving

19. `resolve` checks every capability that stands in `provides` or `requires` of an enabled plugin, or in the app's `providers`.
20. A provided version is valid when it is a text and `semver.valid(value) === value`. So `1.2.0` is, and `^1.0`, `1.2`, `v1.2.0`, `1.2.0+b1` and `null` are not.
21. A need is valid when it is a text and `semver.validRange(value)` is not `null`. So `^1.0` and `*` are, and `latest` is not.
22. A version fits a valid need when `semver.satisfies(version, range)` is true, without options.
23. A chosen plugin that is enabled and provides the capability is its provider.
24. Without a choice, the only provider is the provider. `core.auth` is the exception: it always needs a choice (RFC 45 rule 2).
25. For one capability, only the first line that applies is reported:

    | #   | Code                             | Applies when                                                 |
    | --- | -------------------------------- | ------------------------------------------------------------ |
    | 1   | `plugin.invalid_manifest`        | A provided version or a need of this capability is not valid |
    | 2   | `plugin.invalid_choice`          | The chosen plugin is not enabled, or does not provide it     |
    | 3   | `plugin.missing_capability`      | No enabled plugin provides it                                |
    | 4   | `plugin.several_providers`       | More than one provides it, and none is chosen                |
    | 5   | `plugin.incompatible_capability` | The provider's version does not fit every need               |
26. One run reports the problems of all capabilities.
27. With any problem, the outcome holds no resolution.
28. The outcome does not depend on the order of `plugins`: every list in it is sorted by capability, then by plugin, then by field, comparing with `<`.
### What a problem says

29. `capability` is the capability. For rule 14 it is absent, `plugin` names the plugin instead, and all lists except `where` are empty.
30. `chosen` is the app's choice for the capability, whatever the code. It is absent when the app chose nothing.
31. `providers` lists every enabled plugin that provides the capability in a valid version.
32. `needs` lists every plugin with a valid need of the capability, with its range.
33. `misfits` of a provider names the plugins in `needs` whose range its version does not fit. A plugin with an invalid need is never in it.
34. `invalid` lists every value that rule 20 or 21 refuses.
35. `solvedBy` lists the providers without `misfits`. It is filled only for `plugin.incompatible_capability`.
36. `where` holds the texts of the table under "Errors".
37. `message` and `fix` say what that table asks for. The parts of `message` are joined by a line break, without indentation.
38. In `message`, `where` and `fix`, every text that comes from a manifest, from the app or from a call stands as it is when it has 1 to 214 characters, all of them
    from space to `~` in ASCII. Any other text is written in its **safe form**.
39. The safe form is what `JSON.stringify` gives, in which every character that is still outside that range is written as `\u` and four hexadecimal digits. It is cut after 216
    characters, and `...` follows. So no valid name is cut: npm allows 214 for a package.
40. An invalid value, and a name that breaks rule 2, is always written in its safe form.
### Connecting

41. `ctx.use(name)` gives an object that stands for the service of the provider in the resolution.
42. That object has one method for each function that is an own entry of the provider's service, and nothing else: nothing inherited, and no `then`
    unless the service has it.
43. A call passes on two things: the provider's own context, then the input. The caller's context is never passed on.
44. A context holds `use` and `settings` (RFC 10), and nothing else. It gives no access to data.
45. In a call, `this` is the provider's service.
46. What the provider's method returns or throws reaches the caller unchanged. Nothing is copied on the way, and the same holds for the input. So a provider gives a new object with each call and keeps none that it gave, unless it is frozen with all its parts. And a caller leaves its input alone until the call is over. Otherwise one plugin could sort a list, and another one would get it sorted. A contract run notices an object that is given twice (RFC 12 rule 23).
47. `ctx.use(name)` throws `plugin.undeclared_capability` when the resolution holds no need of that name for the calling plugin. No provider's code has run then.
48. So a plugin that the resolution does not know gets a context too, and every `use` of it is refused.
49. Wherever a capability's name is looked up, only an own entry counts, never something that every JavaScript object has. So `ctx.use("constructor")` is
    refused by rule 47.
50. `connect` throws `plugin.manifest_mismatch` when the settled provider has no usable service for that capability. A service is usable when it is a plain object, so its
    prototype is `Object.prototype` or `null`, and at least one of its own entries is a function. No instance of a class is, whatever its fields hold.
51. `connect` calls no method of a service.
52. `connect` takes a resolution that `resolve` returned. What it does with one written by hand is not promised.
### Where it lives

53. The types and error codes are in `contracts`. `readManifests`, `resolve` and `connect` are in `kernel`.
## Tables and types

No tables. In `contracts`:

```ts
export interface Capabilities {}
export type CapabilityName = keyof Capabilities & string;

export type Json = string | number | boolean | null | Json[] | { [key: string]: Json };
type Plain<T> = 0 extends 1 & T
  ? never // any
  : [Json] extends [T]
    ? [T] extends [Json | undefined]
      ? T
      : never // Json itself, but not unknown
    : T extends string | number | boolean | null | undefined
      ? T
      : T extends ((...args: never) => unknown) | (abstract new (...args: never) => unknown) | { prototype: unknown }
        ? never
        : T extends object
          ? keyof T extends never
            ? never
            : { [K in keyof T]: Plain<T[K]> } & NoAny<T>
          : never;
type NoAny<T> = { [K in keyof T as 0 extends 1 & T[K] ? K : never]-?: never }; // without it, an optional any passes
type Call<O, Before extends unknown[]> = 0 extends 1 & O
  ? never
  : O extends { input: infer I; output: infer R }
    ? 0 extends (1 & I) | (1 & R)
      ? never
      : true extends ([I] extends [never] ? true : I extends readonly unknown[] ? true : false)
        ? never
        : undefined extends R
          ? never
          : [I, I, R] extends [object, Plain<I>, Plain<R>]
            ? (...args: [...Before, input: I]) => Promise<R>
            : never
    : never;

export type Client<C> = { [M in keyof C]-?: Call<C[M], []> };
export type Service<C> = { [M in keyof C]-?: Call<C[M], [ctx: PluginContext]> };
export interface PluginContext {
  use<N extends CapabilityName>(name: N): Client<Capabilities[N]>;
}
export interface PluginCode {
  services?: { [N in CapabilityName]?: Service<Capabilities[N]> };
}

export interface PluginManifest {
  // what a usable manifest holds, as far as this RFC reads it
  format: 1;
  provides?: Record<string, unknown>; // capability: exact version
  requires?: Record<string, unknown>; // capability: range
}
export type ManifestRead =
  | { ok: true; content: unknown; folder: string }
  | { ok: false; reason: "package_not_found" | "no_manifest" | "not_json" | "name_twice" };
export interface AppPlugins {
  plugins: readonly string[];
  providers?: Record<string, string>; // capability: package name
}

export interface Resolution {
  capabilities: { name: string; provider: string; version: string }[];
  needs: { capability: string; plugin: string; range: string }[];
}
export type ResolveCode =
  | "plugin.not_installed"
  | "plugin.invalid_manifest"
  | "plugin.invalid_choice"
  | "plugin.missing_capability"
  | "plugin.several_providers"
  | "plugin.incompatible_capability";
export interface ResolveProblem {
  code: ResolveCode;
  capability?: string; // this one, or plugin (rule 29)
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

export class PluginError extends Error {
  // thrown by connect and by ctx.use
  readonly code: "plugin.undeclared_capability" | "plugin.manifest_mismatch";
  readonly fix: string;
}
```

In `kernel`:

```ts
export function readManifests(appFolder: string, app: AppPlugins): Promise<ReadonlyMap<string, ManifestRead>>;
export function resolve(app: AppPlugins, manifests: ReadonlyMap<string, ManifestRead>): ResolveOutcome;
export function connect(
  resolution: Resolution,
  code: ReadonlyMap<string, PluginCode>,
): (plugin: string) => PluginContext;
```

`kernel` gets one package from outside, `semver`, because needs are read as npm reads them and Node.js has no reader of its own. It is npm's, and needs no other
package when it runs. Whoever maintains `kernel` owns it. It brings no types, so `@types/semver` is added for development.

## Errors

`message` has up to three parts: what is wrong, the providers, and the needs. `N` is the capability and `P` a plugin. In `where`, the
brackets hold `N` in its safe form (rule 39), so for `comm.notify` the text is `app: providers["comm.notify"]`. `resolve` does not know the name of the app's file; a command that prints a problem may put it there.

- **Providers:** each with its version, and "does not fit" with the names in `misfits`. Without any: "No enabled plugin provides it."
- **Needs:** each plugin with its range. Without any: "No plugin needs it."

| Code                                       | What is wrong                                                          | Other parts | `where`                                                               | `fix`                                                                                                            |
| ------------------------------------------ | ---------------------------------------------------------------------- | ----------- | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `plugin.invalid_manifest`, for a value     | Each plugin, `N` and the value                                         | None        | For each value `P: provides[N]` or `P: requires[N]`                   | Write an exact version under `provides`, a range under `requires`                                                |
| `plugin.not_installed`                     | `P` stands in `plugins`, and no package with this name is installed    | None        | `app: plugins`                                                        | Install the package, or take it out of `plugins`                                                                 |
| `plugin.invalid_manifest`, for rule 14     | `P`, and what is wrong. For line 8, each name that breaks rule 2       | None        | `P: plugin.manifest.json`                                             | Correct the manifest                                                                                             |
| `plugin.invalid_choice`                    | `N`, the choice, and whether it is not enabled or does not provide `N` | Both        | `app: providers[N]`                                                   | Choose one of the providers. Without any: there is no plugin to choose, so enable one                            |
| `plugin.missing_capability`                | `N` has no provider                                                    | Both        | For each need `P: requires[N]`. Rule 25 leaves no case without a need | Enable a plugin that provides it, or disable those that need it, by name                                         |
| `plugin.several_providers`                 | `N`, how many, none chosen                                             | Both        | `app: providers[N]`                                                   | Choose one of the providers                                                                                      |
| `plugin.incompatible_capability`           | `N`, and the settled provider                                          | Both        | `P: requires[N]` for each plugin that it does not fit                 | With `solvedBy`: choose one of those. Without: one must change, the provider or the plugins that it does not fit |
| `plugin.undeclared_capability`             | The calling plugin and `N`                                             | None        | Not a file: the call                                                  | Add the missing line under `requires`: `N: "<range>"`, with `N` in its safe form                                 |
| `plugin.manifest_mismatch`, from `connect` | The provider, `N`, and that its code has no usable service             | None        | Not a file: the code                                                  | Write the service as an object with its methods, not as a class, or take `N` out of `provides`                   |
## Security and tenancy

- **Who may do this:** whoever can change the app's files. Nothing here is reached by a request.
- **Plugins are trusted code.** Rules 47 to 49 catch mistakes, not attacks: code in the same process can get around them.
- **Rights: a provider can lend its own.** It works with its own context (rule 43), is not told who calls, and its answer goes back unchanged (rule 46). So a plugin,
  and the person behind it, can get through a provider what they could not get themselves. Today nothing hangs on this, because a context gives no access to
  data (rule 44). Until it is decided whose rights count, no context may.
- **Workspaces:** there are none yet. A provider gets a context with each call and none when it is loaded, so it has no older one to mix it up with. It can still hand the
  same list from its memory to two callers. The design that brings workspaces has to rule that out.
- **A manifest is read before anyone trusts the plugin.** Rules 2 and 38 to 40 keep it from writing lines of its own into an error, or from hiding part of a name.
- **Repeat, retry, two at once, a crash:** resolving changes and writes nothing, so each run stands alone. A call is not repeated here.
- **Error texts** name plugins and versions of the app. They are for its developer, not for a reply to a request. The other fields of a problem hold the raw texts, so whoever
  prints them has to follow rules 38 to 40.
## What we did not choose, and why

| Alternative                                                          | Why not                                                                                                                                                                        |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Reading version ranges ourselves                                     | It saves a package, but every difference from npm would be a fault, and the rules for versions such as `1.3.0-beta.1` are easy to get wrong                                    |
| A provider is a function that is called once and returns the service | It would keep one context for all calls. RFC 5 passes the context with every call of a hook, and this does the same. What a provider must open belongs in its `start` (FND-11) |
| Asking the plugin's code what it provides                            | It runs code of a plugin that may not even fit (FND-10)                                                                                                                        |
| The plugin's `key` as its name in the choice                         | A fork keeps the key, so the key cannot tell the two apart. The app already lists package names                                                                                |
| Contracts as interfaces with ordinary methods                        | They allow several signatures, type parameters and callbacks, and TypeScript cannot refuse all of them. A wrong provider then compiles, and fails at run time                  |
| Letting contracts pass live objects                                  | A callback or a map works today and fails for every provider and user once a plugin runs in a process of its own. Loosening rule 4 later breaks nobody, tightening it does     |
| Classes as services                                                  | They bring inherited names that are no part of the contract, and some would work and others not                                                                                |
| Any text as a capability's name                                      | A name could hold a line break with a false "Fix", or a character that nobody sees                                                                                             |
| Refusing a capability that nobody declared                           | A manifest does not say where a contract is. A misspelled name still fails, as a missing capability                                                                            |
## Left out

- **Named here because builders will meet it:** `@scope/sdk` later passes on these types, each by its name (ADR 2 rule 10), and adds
  `definePlugin`. Until then tests import from `contracts` and write manifests by hand.
- **Whose rights count when one plugin calls another.** FND-20 does not cover it. It has to be decided before the first plugin that reads records.
- Known providers that are installed but not enabled. RFC 5 shows them in its example, and that stays the aim.
- `optional` needs, one provider with two major versions, and capabilities that the core supplies. The plugin in RFC 5 needs `core.jobs`, so it does not resolve yet. Which core
  names no plugin may provide has to be settled before the first of them exists.
- The lock file. It has to show when an update moved a capability to another provider, because `resolve` does not report that.
- The start order and circles of needs (RFC 11), and two plugins with the same key (RFC 9).
- Streams and large files in a contract. They are not plain data, so the design of file storage has to say how they pass.
- Contract tests. Until they exist, a swap is not proven safe.
- Loading the app's configuration and the plugins' code, a command to resolve, and calls from the app's own code.
## How to test it

Expected results are written by hand. `resolve` needs only plain objects, and `connect` gets its resolution from it. Rules 10 and 11 need small packages in a
temporary folder. One of them lists only `"."` under `exports`.

| Criteria    | Rules                         | Test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------- | ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| S-001.1     | 1, 5, 7, 12, 20, 21, 41 to 51 | The call arrives with the provider's own context, and its answer returns. An undeclared call, and `constructor`, are refused before the provider runs. A package that writes a file when loaded leaves none. A service that uses `this`; `await ctx.use(...)`; a class instance with one function of its own                                                                                                                                                                                                                                                                                                 |
| S-001.2     | 8, 9, 19, 23, 24, 28, 30      | The example with each choice. The list in every order and with a name twice gives a deeply equal outcome. Plugins named `a` and `a-b`                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| S-001.3     | 22, 25, 29 to 37              | No provider, too old, and chosen too old. With `alerts` needing `~1.2.0` beside `survey` needing `^1.3`, `solvedBy` is empty                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| S-001.4     | 25, 31, 33, 37                | Two providers with a need, without one, and with one version that fits                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| S-001.5     | 14 to 18, 25 to 37            | Each criterion as written. In rule 25, lines 1 and 2, 2 and 3, and 4 and 5 apply at once, and only the first is reported. Each line of rule 14, and two plugins with different ones. A need `latest` beside a valid one: `misfits` is empty                                                                                                                                                                                                                                                                                                                                                                  |
| Limits      | 10, 20 to 22                  | `^1.2` with 1.2.0, 1.9.0, 2.0.0; `^0.3` with 0.3.5, 0.4.0; `null` and a number as version and as range. The names `../side`, `one/deep/x` and `node:fs`: each `package_not_found`                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Contracts   | 3 to 6                        | Must not compile, for caller and provider: `any`, `unknown`, `object`, `{}`, a function, a class (`typeof Money`, also an abstract one and one with a private constructor), a date, a map and bytes, each as input or output, inside a field and inside an optional field; an input that is a text or a list, a union with a list in it, or two parts that exclude each other; an output that is or may be `undefined`; an ordinary method in place of a pair. A service without an operation, or with a wrong output. Compiled with `exactOptionalPropertyTypes` on and off, because `strict` leaves it off |
| Error texts | 2, 38 to 40                   | A name with a line break and a false "Fix", with an escape character, and with U+200B at its end. A valid range with a line break, `">=1.0.0\n  <2.0.0"`. A text of 214 and one of 215 characters. No printed line comes from a manifest                                                                                                                                                                                                                                                                                                                                                                     |

## Changes

- 2026-12-22, rule 11 and `ManifestRead`: `readManifests` also gives the folder of each manifest. RFC 9 loads the code from there, so that with two installed copies the
  code belongs to the manifest that was read.
- 2026-12-22, the example and "Left out": the configuration is `app.config.json` (FND-21), so there is no `defineApp`.
- 2026-12-22, rule 10: the package is looked for from a file in the app's folder. Tried on Node.js 26: from the folder itself, a copy in the folder above is found.
- 2026-12-22, rules 11 and 14: a name that stands twice in a manifest is refused. A person reads the first, and `JSON.parse` takes the last.
- 2026-12-22, rule 44: a context also holds the plugin's own settings, which RFC 10 adds.
- 2026-12-22, by RFC 11: `resolve` also gives `plugin.circular_need`, when it found no other problem. `PluginError` gets the code `plugin.not_running`.
- 2026-12-22, by RFC 12: `connect` can be told that only some plugins are loaded. Rule 50 then holds for these, and a call to another is rejected with `plugin.not_running`.
- 2026-12-22, rules 3 and 6, `Plain` and `Call`: a list in a union, and a class itself, compiled although the rules refuse both. Tried with TypeScript 7.0.2: with the
  changed lines both are refused, also a class with a private constructor and an input that no value fits, and the good contracts still compile. An object with a field `prototype` is refused too.
- 2026-12-22, rule 10: a name such as `../side` or `one/deep/x` is no package name. Tried on Node.js 26: for the first, `findPackageJSON` gives a folder outside the app, for the
  second the package `one`, and for `node:fs` it throws.
- 2026-12-22, rule 37: how the parts of a message are joined.
- 2026-12-23, rule 50 and `PluginError`: code that lacks what its manifest states gives `plugin.manifest_mismatch`. `plugin.invalid_manifest` stands only for a manifest that is wrong by itself.
- 2026-12-23, rule 11: a manifest has a limit for its size, and is an ordinary file. A link to a pipe would have kept a check of somebody else's app waiting for ever.
- 2026-12-23, rule 46: a value that goes through a service is shared, so who may change it is said. In a trial, one plugin changed what another one got.
- 2026-12-23, rule 14: a plugin that is not installed gives `plugin.not_installed`. An app developer looked for a mistake in a manifest that was not there.
- 2026-12-23, rule 24: `core.auth` always needs a choice. Whoever provides it lets people in. It has a type of its own, because rule 4 allows no functions in an input (RFC 45 rule 32).

# UI extensions

Plugins ship ready-built UI files that the admin loads at runtime. Installing a plugin does not rebuild the admin (EXP-04, still a prototype). The admin has one framework, React, and a small mount contract lets a plugin bring another one (EXP-06).

## Lessons from others

| Project                                                                                                                            | What it does                                                                                                        | What we take                                                                    |
| ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| [Payload](https://github.com/payloadcms/payload/blob/c3bb921197a77055b2870b1f63206c935adb3893/docs/custom-components/overview.mdx) | Component file paths in the configuration are collected into a generated import file                                | Metadata stays free of UI code. We avoid the build it needs                     |
| [Grafana](https://grafana.com/blog/react-19-is-coming-to-grafana-what-plugin-developers-need-to-know)                              | Every plugin runs on the host's copy of React. The React 19 release required plugin fixes, and a scanner finds them | A React major is a breaking change of our UI contract, and we ship the scanner  |
| [Backstage](https://backstage.io/docs/next/frontend-system/architecture/extensions)                                                | Extensions form a tree with typed inputs and outputs, and integrators can move or disable each one                  | Typed slots, stable IDs, and control by the application                         |
| [Shopify](https://shopify.dev/docs/apps/build/app-extensions/optimize-bundle-size.md)                                              | Recent extensions use a remote DOM, with a 64 KB compressed limit checked at deploy                                 | Size limits checked by tools. A remote DOM is a later option for untrusted code |

## Three ways to extend

| Tier            | What the plugin supplies                                                              | Use it for                                             | Rebuild |
| --------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------ | ------- |
| 1. Declared     | Data only: menu items, columns, row actions, panels showing fields, dashboard queries | Most plugins                                           | None    |
| 2. React module | A component that uses the shared UI SDK                                               | Field editors, custom pages, rich widgets              | None    |
| 3. Mount        | `mount(element, context)` returning `update` and `unmount`                            | An existing Vue or Svelte screen, a map, a game canvas | None    |

Tier 1 comes first because it cannot crash, follows the theme, and can be read by an agent. Every action already has an input schema, so a declared row action gets its form for free (BEH-01).

Tier 3 receives the value, a change callback, theme tokens, locale and a scoped client. It does not get React context, shared dialogs or form internals. Its author pays for the extra framework in download size.

```
contribute("record.panel", {
  id: "sla.clock",
  when: { collection: "ticket", can: "sla.read" },
  order: 40,
  load: () => import("./clock.js"),
});
```

## How loading works

The page has a browser import map. It points `react`, `react-dom` and `@fw/ui` to one copy each. Plugin files are standard modules that leave those names unresolved.

An early test in Chromium supports this. It ran under a content security policy that allows scripts only from the same origin plus the hash of the import map:

- A small plugin, built separately, used React state and read context from the host.
- A plugin that bundled its own React failed on its first hook. The failure stayed inside its slot.
- A missing plugin file also failed only in its slot.
- A plugin without React worked through the mount contract.

Firefox and Safari are not tested. If either fails, the fallback is an optional admin build step that uses the same plugin source, slots and manifest. It would cost self-hosters a build, but would not change plugin code.

Module federation is rejected. It solves the same sharing problem with its own runtime and build plugins, while import maps are a browser feature. Iframes are rejected as the default because forms, focus and dialogs do not cross them well. They remain the route for untrusted code later.

## Slots

A slot has a name, a typed input, a cardinality and a stability label. The stage First apps delivers these with the UI SDK, because the three test applications need them:

- `nav.item`, `page`, `settings.page`, `command`
- `list.column`, `list.action`, `list.bulkAction`, `list.layout`
- `record.panel`, `record.action`, `record.header`
- `field.editor`, `field.cell`, `field.filter`
- `dashboard.widget`, `richtext.block`

Rules:

- Order is a number, then the ID. Load order never matters.
- The application can move, disable or configure any contribution by ID.
- Two editors for one field type need an explicit choice, as with capabilities (FND-04).
- Plugins can define slots. Theirs are named with the plugin ID.
- There is no way to patch another component. A missing slot is a feature request.

The manifest will list UI entries as data. Until this is designed, a manifest with this section is refused ([RFC 9](../../rfcs/0009-loading-an-app.md)). Tools can then read them without running code (FND-10):

```
"admin": {
  "sdk": "^1.0.0",
  "entries": [{ "slot": "record.panel", "id": "sla.clock", "kind": "react",
                "file": "ui/clock.4f1c.js", "hash": "sha256-...", "bytes": 8120 }]
}
```

The build creates this from `contribute` calls. `kind` is `declared`, `react` or `mount`. Called hosts go in the manifest's `uses` list.

`when` is checked when the workspace opens and again when access changes. The server filters contributions first, so names of forbidden features are not sent.

## Installing a plugin

1. Add the package and enable it in the configuration.
2. Run `fw resolve` and commit the lock file. Then `fw check` tests capabilities, UI SDK range, file hashes and sizes.
3. Run `migrate` if the plugin has schema.
4. Restart. The boot reply lists the new files.

There is no bundler step, but a restart is still needed, since server code changed too. A container user builds a new image with the package in it. That image build does not run a UI bundler.

## Versions and limits

The UI SDK is a capability, `ui.sdk`, with its own version (EVO-01). React's major version belongs to it. Plugins declare a range. A mismatch stops startup and names the plugin.

When the major changes, the old and new SDK are supported in separate releases. Two React copies on one page are not supported, except through mount.

| Limit                                | Default                      |
| ------------------------------------ | ---------------------------- |
| One contribution's compressed code   | 100 KB warning, 250 KB error |
| Time before a slot shows a failure   | 10 seconds                   |
| Contributions per slot shown at once | 20, then a "more" control    |

Plugin UI runs with the signed-in person's session. It is trusted code, like the server part (FND-05). Session cookies stay unreadable to scripts, and the browser policy lists only declared hosts. This limits mistakes. It does not contain a malicious plugin.

## Depends on

- FND-04: the UI SDK is a versioned capability.
- FND-05: UI code is trusted in version 1.
- FND-08, FND-10: the lock file and manifest name the UI files.
- BEH-01: declared actions get forms from their schema.
- EXP-01: plugin UI uses the same client as the admin.

## Affects

- FND-10: the manifest gains the `admin` section shown above.
- EVO-01: a React major becomes a `ui.sdk` major.
- DEV-11: the plugin build must leave shared modules out.
- TRU-09: plugins declare the hosts their UI calls. This is checked, not enforced.
- AIN-01: declared contributions are readable as data.

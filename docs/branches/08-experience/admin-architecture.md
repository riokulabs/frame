# Admin architecture

The admin is one React application, built once by us and shipped as static files. It reads the schema at runtime and builds its screens from it, so a new collection needs no admin build (EXP-03, EXP-07).

## Parts

| Part           | Job                                                                           | Talks to               |
| -------------- | ----------------------------------------------------------------------------- | ---------------------- |
| Shell          | Sign-in state, workspace switcher, navigation, command palette, error screens | Boot document          |
| Screen engine  | Turns collection metadata into lists, forms and detail pages                  | Metadata, headless kit |
| Headless kit   | List, form, access and live-update state with no styling (EXP-12)             | SDK                    |
| Components     | Accessible styled controls built on theme tokens                              | Kit                    |
| Extension host | Loads plugin modules and places them in slots                                 | Boot document          |

The kit is a separate package because portals use it too. If the admin needs something the kit cannot do, the kit is changed.

## Why React

Plugin authors need one stable target. React is also what [Payload](https://github.com/payloadcms/payload/blob/c3bb921197a77055b2870b1f63206c935adb3893/docs/custom-components/overview.mdx), [Grafana](https://grafana.com/blog/react-19-is-coming-to-grafana-what-plugin-developers-need-to-know) and Backstage plugins are written in, so experience carries over. A server-rendered framework is rejected. It would add a rendering server to a tool that sits behind sign-in.

## Startup

1. The browser loads `index.html`. The web role renders this small file, and it is never cached.
2. It carries the import map, the build ID and the base path. Everything else is content-hashed and cached for a year.
3. The shell calls `GET /_ui/boot`. The reply holds the principal, workspaces, theme, locale, enabled plugins and their contributions.
4. Metadata for one collection is fetched when a screen first needs it. Its cache key includes the schema hash.

Metadata is filtered by access. A field that a person can never read is absent. A field hidden only on some records is shown as locked on those records, never as empty, because the reply lists it as restricted (AUT-08).

## Routing and data

- Routes are `/w/{workspace}/c/{collection}/{id}`. A plugin page lives under `/w/{workspace}/p/{plugin}/...` and cannot claim another path.
- Filters, sort, page and open tab are in the URL, so a link restores the view. Values marked sensitive in the schema are kept out of it.
- One query cache holds server data. Form edits are kept apart from it, so a background refresh never overwrites typing.
- Lists fetch 50 rows by default and at most 200. They name the fields they show, so the server never loads the rest.

## Generated screens and overrides

Overrides are applied from the widest to the narrowest. The later one wins. The hint in a schema file is planned: [S-020](../../specs/S-020-read-the-schema-files.md) has no key for it yet, and refuses one.

| Level               | Example                                       | Where it lives            |
| ------------------- | --------------------------------------------- | ------------------------- |
| Field type default  | A date uses the date picker                   | Core or a field plugin    |
| Schema hint         | "ui": {"group": "Billing", "widget": "money"} | Schema file               |
| Contribution        | A plugin adds a column or panel               | Plugin                    |
| Application choice  | Hide that panel, reorder tabs                 | Application configuration |
| Personal preference | Column width, density                         | User data                 |

Overriding one field does not mean taking over the form. Replacing a whole page is possible, but that page then owns its behavior and is listed by `doctor` as a full override. Hints refer to stable IDs (DAT-05), so a rename does not break them.

An unknown widget name fails `check`. In production it falls back to the field type default and logs one warning.

## Access in the interface

The boot reply has a summary per collection: which actions are possible, and which fields can be read or written. This is enough to hide menus and disable fields. Rules that depend on a record need its values, so a detail page asks for `can` on that record. Lists ask only when row actions are visible (EXP-08).

The summary is a hint. The server still decides (AUT-02), and a 403 after a visible button triggers a refresh of the summary.

## Version skew

A tab can stay open across a deploy. Each request sends the schema hash it was built from, and each reply returns the current one.

- **Different, request valid:** it succeeds and a "new version" notice appears.
- **Different, request rejected:** the form keeps its text, reloads the metadata and marks fields that no longer exist.
- **A file is gone:** the shell compares build IDs and offers a reload. It never reloads over unsaved work.

During a rolling deploy one process may be asked for a file that only another version has. The release step therefore copies UI files to file storage (OPS-02). A web process serves its own files first, then that copy. Copies are kept for 7 days.

## Budgets

These are targets to test, not measurements.

| Measure                                 | Target              |
| --------------------------------------- | ------------------- |
| First load, compressed JavaScript       | 300 KB              |
| List of 50 rows after the reply arrives | 100 ms              |
| Typing in a form with 200 fields        | Under 50 ms per key |
| Boot reply for 100 collections          | 50 KB compressed    |

## Depends on

- EXP-01: the admin has no private route.
- AUT-08: replies name restricted values.
- DAT-04: screens are built from the IR.
- DAT-05: hints and views survive renames.
- AUT-02: the access summary comes from the compiled plan.
- OPS-02: file storage holds older UI files.

## Affects

- CON-01: `edge-rest` is required whenever the admin is installed.
- AUT-01: rules must be reducible to a summary and a per-record answer.
- OPS-01: the release step also copies UI files.
- DEV-05: metadata and generated types share one source.

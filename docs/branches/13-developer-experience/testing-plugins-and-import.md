# Testing, plugin authoring and import

Each test gets its own workspace, so tests run in parallel on a real database without rolling back transactions (DEV-08). This page also covers how a plugin is built and published, and how a project moves over from another content system.

## Test kit

```
test("closing pauses the clock", async () => {
  const t = await testApp.workspace();
  const agent = await t.member({ role: "agent" });
  const ticket = await agent.ticket.create({ subject: "Help" });
  await agent.ticket.close(ticket);
  await t.settle();
  expect(await t.events("ticket.closed")).toHaveLength(1);
});
```

| Test type | Written by                                  | Checks                                                                                      |
| --------- | ------------------------------------------- | ------------------------------------------------------------------------------------------- |
| Unit      | Author                                      | Conditions, computed fields and pure code, with no database                                 |
| Action    | Author                                      | An action with real rules, outbox and jobs                                                  |
| Contract  | Owner of the capability                     | Any provider behaves as promised                                                            |
| Leak      | Generated                                   | No action crosses workspaces or shows a forbidden field                                     |
| Interface | Author, plus generated accessibility checks | Slots, keyboard use, failure states                                                         |
| Upgrade   | Generated                                   | Migrations replay, and the last release still works with the new schema                     |
| Hook      | Generated                                   | Hooks respect time limits, make no outside calls inside a transaction, and tolerate repeats |
| Race      | Author, with `t.race()`                     | Competing clients start together and one result is correct                                  |

Wrapping each test in a transaction is rejected. After-commit work would never run, and retryable transactions (DAT-07) could not be tested. Each runner process gets one database, and each test a new workspace. Tests of global collections or workspace moves ask for their own database.

The kit controls time, IDs and random values. `settle()` runs jobs and timers until nothing is due, with a limit that reports loops. Mail and HTTP go to recorders, and an unexpected outside call fails the test.

The leak suite reads the action catalog. For every action it creates the same data in two workspaces and calls across them, including through relations, search, files, events and error messages. A new action without test input fails the suite, so nothing is skipped silently.

`t.race()` runs several clients with separate connections. Core and allocation tests repeat it on both engines and on a three-node Galera cluster. Contract tests can also pass plugin calls through a message boundary (TRU-13).

By default, `fw test` uses one engine. CI runs both at the lowest and newest supported versions. Core CI also runs the security tests listed for ASVS (TRU-12). A plugin that skips one engine must say so in its manifest.

## Seeds and fixtures

Seeds are TypeScript functions that call actions, so they obey the same rules as other writes. Each record has a seed key, and running a seed twice changes nothing. Seeds are refused in production unless marked as required setup data.

Factories are generated from the schema. They create valid records, take overrides and use a fixed random seed. `fw seed --scale 100000` makes volume data for performance work.

## Writing a plugin

1. `fw plugin new sla` creates a manifest, one action, one slot, a test and a page.
2. `fw dev` loads it from `plugins/` with reload.
3. `fw plugin check` runs types, tests on both engines, contracts, leaks, accessibility and sizes.
4. `fw plugin pack` builds the package and lists what it adds: tables, permissions, hosts and slots.
5. Publish to npm or any compatible private registry.

A plugin outside an application uses a small host application from the scaffold.

| In the package                | Rule                                                        |
| ----------------------------- | ----------------------------------------------------------- |
| Server code                   | Compiled ES modules with types                              |
| Interface files               | Built with our preset, hashed, with shared modules left out |
| Manifest, docs, error catalog | Generated and validated                                     |
| `@riokulabs/frame`, UI SDK    | Peer dependencies, never bundled                            |
| Install scripts               | Not allowed                                                 |

The report of `fw plugin check` is attached to the release with the versions tested. Our own plugins are tested with the framework version that they are released with.

The framework itself is one monorepo. All packages of ours share one version, our plugins too (EVO-03). These depend on capabilities like anyone else's.

## Import from other content systems

The importer moves schema and data. It reports custom code but does not translate it (DEV-12).

| Step      | Input                                        | Result                                                       |
| --------- | -------------------------------------------- | ------------------------------------------------------------ |
| 1. Report | Project folder                               | What maps, what changes, what needs work. Nothing is written |
| 2. Schema | The other system's schema                    | Schema files with new stable IDs and a saved ID map          |
| 3. Data   | Read-only database connection or export file | Records created through import batches                       |
| 4. Files  | Upload folder or bucket                      | File records, with old addresses mapped                      |
| 5. Repeat | Same source later                            | Only changes since the last run                              |
| 6. Verify | Both systems                                 | Counts, relation checks and sampled comparisons              |

Drafts and locales become layers (DAT-12). Roles arrive as proposals, for a person to review. Custom code is listed with a suggested action or hook. Custom fields and plugins are mapped if known, and otherwise kept as JSON and reported.

Old IDs are kept as outside IDs ([S-068.5](../../specs/S-068-one-record-under-several-names.md)), since a record accepts only an ID of version 7. So links and later runs match. Passwords move only if the authentication provider can verify the old hash. Otherwise people reset them. An API that imitates the other system is rejected: it would carry another product's behavior forever.

## Depends on

- TEN-02: workspaces isolate tests.
- DAT-07: explains why tests cannot be wrapped in a transaction.
- FND-04: contract suites belong to capabilities.
- FND-10: the build creates the manifest.
- TRU-10: packages have no install scripts, and all but experimental ones wait for an approval at npm.
- DAT-37: imports run as resumable batches.
- DAT-05: imported fields get stable IDs.
- DAT-12: drafts and locales need layers before import.

## Affects

- TEN-01: creating a workspace must be cheap, under 50 ms in tests.
- BEH-03: jobs and timers need a controllable clock.
- FND-04: every capability must publish its test suite.
- DAT-17: imported records keep their old IDs as external IDs.

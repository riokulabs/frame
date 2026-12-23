# Types, SDK, errors and documentation

Types are written out as plain interfaces from the IR, because inferring them from schema gets slow as projects grow (DEV-05). Errors and documentation are also treated as data, so tools and agents can look them up.

## Why types are generated

In a small synthetic test, generated types were checked faster than inferred ones and used less memory.

Some editor plugins and framework tools still need the older compiler. [TypeScript 7.0 has no programming interface](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/), and a different one is planned for 7.1. The generator therefore writes text and never uses the compiler.

## Generated types

One file has flat interfaces for each collection: the record, and what creating and changing take. The `Registry` interface lists them ([RFC 46](../../rfcs/0046-types-from-the-schema.md)).

- Reads return only the selected fields and populated relations.
- A field that access rules may hide is optional in client types. Server actions running with system rights see it as present.
- Runtime fields (DAT-14) are typed as a JSON map, since they differ per workspace.
- Deeply nested population stops at 4 levels in types. Deeper results need an explicit type.
- Only an app adds to `Registry`, from its merged model. If a plugin did too, a field that the app adds to the plugin's collection would not compile.

Budget: generation under 500 ms for 500 collections, and type instantiations per query are tracked in CI.

## SDK

There is one TypeScript client. Its runtime is generic and small, and project types add no code (DEV-07). It handles sign-in, retries, idempotency keys, versions, pages, file uploads and live signals.

```
const ticket = await fw.ticket.get(id, { select: ["subject", "assignee"] });
await fw.ticket.update(ticket, { subject: "Printer on fire" });
```

Passing the record supplies its version. Passing an ID alone does not compile for a replacing update (DAT-06).

Retries happen only for reads, for calls with an idempotency key, and for creates that carry their own UUIDv7. A repeated create with the same content counts as done for whoever created the record and may still read it ([S-049.1](../../specs/S-049-save-a-record-and-know-its-history.md)). The client accepts unknown output fields. Each reply carries the schema hash, and in development a mismatch prints a warning with the command that fixes it.

Other languages use the OpenAPI document with a standard generator. We test two generators in CI but do not publish those clients.

## Error catalog

Each package has a catalog file. An error that is not listed cannot be thrown through the public API (DEV-09).

| Field                                | Example                                                 |
| ------------------------------------ | ------------------------------------------------------- |
| Code                                 | data.version\_conflict                                  |
| Meaning                              | The record changed after it was read                    |
| HTTP status and other protocol codes | 412, `ABORTED`                                          |
| Location                             | JSON pointer for input, file and line for project files |
| Fix                                  | Read the record again, compare and resend               |
| Retry                                | No, not without a new read                              |
| Docs                                 | A page that ships with the package                      |

A Problem Details reply uses the page address as its `type` (CON-02). Every code has the form area.reason, so its first part says where to look (CON-16). RFC 6 and the page Edges and standards list them. Codes are never reused for another meaning.

Development errors include a code excerpt and, where safe, a command that applies the fix. Production replies omit internal names. A record that is missing and one that is forbidden give the same reply, and only the server log knows the difference. Every failure has the number of its request.

## Debugging

- `fw explain access` shows each rule, its result and the final condition.
- `fw explain query` shows the plan, SQL, indexes and time on the current engine.
- `fw explain change` follows a commit through its events, jobs and rules, using the stored cause.
- The admin has a developer panel in development only. It shows the actions, SQL and slots behind the current screen.
- Traces use OpenTelemetry names. Nothing needs an outside service.

`explain` in production needs its own permission, because it reveals rules.

## Documentation

Markdown pages ship inside each npm package (DEV-10). The installed version and its guide can then never disagree, and it works offline. The website and `fw docs search` use the same files.

- Four kinds of page: tutorial, task guide, reference and explanation.
- Reference pages are generated from the IR, action catalog, error catalog and command definitions.
- Every example is a real file that CI compiles and runs.
- Each task guide has one recommended way, its result, and a check command.
- `AGENTS.md` holds a short generated block of at most 150 lines (AIN-13). It points to pages and does not copy them.

A public API item without a page fails the build. An agent task set tests the guides: if an agent fails with only the documentation, the guide is treated as faulty first.

## Depends on

- DAT-04: types, metadata and reference come from the IR.
- DAT-06: update types require a version.
- CON-02: one error model for every protocol.
- DEV-01: errors have a code, location and fix.
- BEH-01: action definitions supply client methods.
- AUT-14: `explain` uses the real evaluator.

## Affects

- AIN-13: the `AGENTS.md` block links to these packaged pages.
- CON-02: the catalog is the source for protocol error codes.
- AIN-01: action search uses the same descriptions.
- FND-04: plugins ship their own catalog and pages.
- Evolution: codes and command output are public contracts.

# Root: purpose and principles

> **This is a plan.** Nothing in it is built unless the code in this repository shows it. An accepted RFC or spec wins over it.

Every branch depends on this page.

## Purpose

A self-hosted TypeScript framework for building multi-tenant, data-heavy applications. People and AI agents build with it and work inside it on equal terms.

The framework is meant to be free and open, so that as many people as possible use it. There is no license yet, so you may read the code but not use it.

## Who it is for

- Teams building their own business applications, such as content, support or operations tools
- Plugin authors who extend or replace parts of an application
- AI agents that build, change or operate those applications

## Principles

1. **Keep the core small.** It holds only what plugins cannot safely add. Everything else is a plugin.
2. **Use one strict write path.** People, plugins, rules, imports and AI all follow the same checks.
3. **Be safe by default.** Unsafe behavior must be asked for explicitly.
4. **Decide once, then run fast.** Access and query plans are compiled, not worked out again for every record.
5. **Make every part replaceable.** Applications depend on capabilities, not on a particular package.
6. **Follow published standards.** A deviation needs a written reason.
7. **Behave the same everywhere.** Both databases, every edge and every deployment size give the same results.
8. **Keep one source of truth for the schema.** Files in Git are the default. No request ever changes a table; a change is always reviewed and applied as its own step.
9. **Scale by adding processes.** No process holds state that others need.
10. **No special treatment.** Every product built on the framework uses the same public interfaces.

## When goals conflict

Earlier items win:

1. Correct and safe data
2. Simple to understand and maintain
3. Fast
4. Flexible
5. Convenient

## Non-goals

- A website builder or page-rendering framework
- A hosted service that people must use
- Support for every database
- Products inside the framework. The sample applications in this plan only test the framework

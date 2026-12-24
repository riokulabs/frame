# 1. Foundation

Foundation starts the system and defines how its parts plug together.

## Main parts

| Part          | What it covers                                        |
| ------------- | ----------------------------------------------------- |
| Runtime       | Processes, their roles and their startup order        |
| Configuration | Typed settings, environments and validation           |
| Capabilities  | What a plugin provides and what it needs              |
| Plugins       | Lifecycle, extension points and boundaries            |
| Packages      | What the core contains and which way dependencies run |

## Connects to

- **Every branch** registers its parts through capabilities.
- **Evolution** decides how plugins stay compatible over time.
- **Trust** decides how far a plugin is trusted.

## Direction so far

- An app is a handler on Node.js, a request in and an answer out. One image runs as web, worker or migrate.
- Applications depend on capabilities, so a forked plugin can replace the original.
- Plugins run in process and are trusted code.

## Detail pages

- Core parts: which parts belong in the core
- Architecture and packages: layers, runtime roles and base choices
- Capabilities and plugins: the rules for replacing a plugin
- Core packages: the 12 packages and what each may import
- Startup and configuration: startup and shutdown order, settings and secrets
- Plugin lifecycle and forks: the manifest, how providers are chosen, and how forks take over
- Extension points: hooks before, inside and after a transaction, and on data changes
- Fields, types and additions: how a plugin adds fields, field types, operators and screens

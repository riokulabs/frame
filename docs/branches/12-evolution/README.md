# 12. Evolution

Evolution lets the framework, its plugins and its applications change without breaking each other.

## Main parts

| Part                 | What it covers                                   |
| -------------------- | ------------------------------------------------ |
| Versioning           | What counts as a breaking change, and where      |
| Deprecation          | Warnings, timelines and replacements             |
| Upgrades             | Tools that update code, configuration and data   |
| Plugin compatibility | Tested ranges and contract tests                 |
| Plugin removal       | What happens to its data, fields and permissions |
| Support policy       | How long each version gets fixes                 |

## Connects to

- **Foundation** versions the capabilities plugins depend on.
- **Data** keeps stable IDs so renames do not break rules.
- **Developer experience** delivers upgrade tools and guides.

## Direction so far

- Capabilities are versioned and have contract tests.
- Rules refer to stable field IDs, not names.
- Proposed: at most one major a year, each supported for at least 24 months, with the old and new ways overlapping before each break.

## Detail pages

- Contracts and versions: what is promised, and what counts as a breaking change
- Upgrades and removal: how old and new overlap, and what happens to a removed plugin's data
- Support and releases: minimum platforms, support length, testing and releases

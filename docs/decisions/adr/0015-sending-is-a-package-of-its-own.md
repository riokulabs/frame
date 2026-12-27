# ADR 0015: The core measures, and a package of its own sends

Status: accepted, 2026-12-26

Register ID: OPS-05 (new wording, stays Recommended)

Replaces: "OpenTelemetry in core with standard HTTP names"

## What made us decide

RFC 30 put the packages of OpenTelemetry into the core. For numbers and traces these are about ten packages with 13 MB, and those that send are still at version 0. An app that sends nothing would install them all the same, and each of their changes would be one of the core.

## Options

| Option                                   | What it costs                                                                                        |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| In the core, as before                   | 13 MB for everybody, and a core that rests on packages at version 0                                  |
| The app sets up OpenTelemetry by itself  | Nothing for us. Each app writes the same file, and knows nothing of actions, jobs and tries          |
| **The core measures, one package sends** | One more package to release, and one more thing to install. Whoever forgets it hears it at the start |

## Decision

**OPS-05:** the core measures, and a package of its own sends by OpenTelemetry, with standard HTTP names.

The package is `@riokulabs/frame-telemetry`. It has the version of all others (EVO-03). [RFC 72](../../rfcs/0072-times-numbers-and-traces.md) has the rules. The list of packages in [ADR 10](./0010-one-package-to-install.md) gets one more, and its list of addresses gets `@riokulabs/frame/telemetry`, which only this package imports. It is released with the first public release, not before.

## What this affects

- **OPS-06,** the ID of a workspace in traces and logs, and not as a label: still holds. The core decides what is handed over, so the package cannot add it to a number.

## What would change our mind

The packages of OpenTelemetry become small and stable, or most apps install ours anyway.

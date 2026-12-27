# ADR 0014: Two example products test the framework, then two apps in real use

Status: accepted, 2026-12-26

Register ID: UCS-01

Replaces: "Test with three small applications: an equipment inventory, a rental desk and ticketing"

## What made us decide

The three applications were to be built with the first admin, which now comes after version 1 ([ADR 13](./0013-drafts-languages-and-admin-come-later.md)). Meanwhile two others exist and run in the check: [invoicing](../../../examples/invoicing/README.md) and [tent rental](../../../examples/tent-rental/README.md). And an example that we write ourselves never shows what hurts somebody who has real users.

## Options

| Option                                     | What it costs                                                                                                                                                                   |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The three applications as planned          | Three more apps to build and keep up. Ticketing needs work that goes on for days, which comes after version 1                                                                   |
| **The two that exist, then two real apps** | Nobody tests relations in a deep tree, taking part offline, or many people who edit one record, unless the examples grow to it. Version 1 waits for somebody outside who builds |
| The two that exist and nothing more        | We find out from the first users what is missing, after the promise not to change things                                                                                        |

## Decision

The framework is tested with invoicing and tent rental, which grow until they use every part of it. Two parts are still missing in both: collections to which records are only added, and live updates. Before version 1, one app of ours that people really use and one from somebody else run for a month.

## What this affects

- **UCS-02**, scarce things, and **UCS-04**, exact money: still tested, by tent rental and by invoicing.
- **UCS-03**, collections to which records are only added: still holds, and **no example uses it yet**. One of the two gets such a collection before version 1.
- **AIN-12**, releases are held to fixed sets of tasks: still holds. The tasks are set in the two example products.
- **FND-19**, plugins can add field types: still holds. It needs an app that uses such a field, and not one of the three in particular.
- **UCS-08**, a plugin of version 1 serves a test application: still holds, and fewer plugins pass.
- **[Presets and test applications](../../use-cases/presets-and-test-apps.md)** describes the three. It stays as a source of cases that are worth testing.

## What would change our mind

A part of the framework that neither example can use in a natural way. Then a third one is written for it.

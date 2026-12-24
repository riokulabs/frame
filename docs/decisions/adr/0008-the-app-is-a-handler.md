# ADR 0008: The app is a handler, and no longer tied to one server

Status: accepted, 2026-12-24

Register ID: FND-01 (new wording, stays Agreed)

Replaces: "TypeScript on Node.js with Fastify"

## What made us decide

Whoever has a server already, such as Hono, Express or Next.js, could not use an app of ours beside it: the app owned the process and the port. Large files, live updates and webhooks would each have been built on `node:http`, and would have made that harder to change.

The old words did not fit any more either. Our code never used Fastify. The [trial of what reads our requests](../../spikes/Q-FND-10-reading-requests.md) found that Node.js alone met every mark, and that Fastify and Hono missed one.

FND-01 is Agreed, so the owner of the project decided it.

## Options

| Option                                       | What it costs                                                                                                         |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Fastify, as it was written                   | Its hooks and plugins beside ours, and an app that runs only there                                                    |
| Our own server alone, as it is built         | Nothing now. Nobody can add an app to what they have                                                                  |
| **A handler, with our server as one way in** | The code of `http` is split. We keep up two more ways in, and what a program outside does wrong in reading reaches us |

## Decision

**FND-01:** TypeScript on Node.js. An app is a handler: a request in, an answer out. Our server is one way to run it. [RFC 58](../../rfcs/0058-routes.md) has the rules.

## What this affects

Directly, and each still holds:

- **DAT-39** (Temporal types) and **EVO-09** (the oldest versions that we support) rest on Node.js, not on Fastify.
- **FND-02** (one image, three roles): the role `web` runs our server. Inside another program, there is no image of ours.
- **FND-17** (ES modules, and plugins import only the SDK): `createApp` has a package of its own for this reason. For whoever installs it, that is the address `@riokulabs/frame/app` ([ADR 10](./0010-one-package-to-install.md)).

Three pages in `branches/01-foundation` still name Fastify when this is merged: `README.md`, `core-packages.md` and `architecture-and-packages.md`. They get the new words in a change of their own.

The goal in the budgets for speed that compares us with code written by hand on Fastify stays: it is something to compare with, and nothing that we use.

## What would change our mind

A server that many people use, and into which neither `fetch` nor a listener of `node:http` fits.

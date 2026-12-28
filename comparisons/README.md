# Beside other frameworks

How fast is the framework, beside others that do the same? This folder has the others, and one command that measures all of them.

## Beside Fastify and NestJS

```sh
node --run build
node tests/trials/run.ts beside
```

It takes about 20 minutes and needs Podman and a computer with 4 cores. Nothing else may run on it meanwhile. The packages of Fastify and NestJS are installed in a container, and never on your computer.

The app is small: tents that a shop rents out, for three companies with 20,005 tents together. Four requests are measured:

| Request                 | What happens                                                                                            |
| ----------------------- | ------------------------------------------------------------------------------------------------------- |
| `GET /hello`            | Nothing: an open address with a small JSON                                                              |
| `GET /api/v1/tents`     | The first 20 tents of the company of whoever asks, and whether there are more                           |
| `PATCH /api/v1/tents`   | One transaction: locks the tent, refuses an old version, writes, and adds who changed what to a history |
| `POST /api/v1/bookings` | One transaction: of two at the same time for the same tent, one is kept. It has a history too           |

Each but the first looks up a token that is stored as a hash, then the member and their roles, in the database. Nothing of that is remembered: a token that has ended is refused at the next request.

### Everybody has to do the same

An app that leaves something out is faster for it. So before anything is measured, all three get the same [questions](../tests/trials/beside/duties.ts): who gets in, what another company sees, 20 changes with the same version at once, 20 bookings for the same tent, wrong input, a token that has ended. One wrong answer stops the run. It also counts while it measures: any other answer than the expected one, or a history that does not fit, and there are no numbers.

**The same for all three:** PostgreSQL 16, its database loaded anew before each start, 40 connections, one process of Node.js, the same processors, 128 people who send the next request as soon as they have an answer, 10,000 answers of each kind before it counts, `NODE_ENV=production`, no line in the log for a request, no compression.

**Written as their users write it,** from their own documentation: [Fastify](./fastify-and-nestjs/with-packages/fastify/server.ts) with `@fastify/postgres`, SQL and a schema for each answer, and [NestJS](./fastify-and-nestjs/with-packages/nestjs/src/main.ts) on Express with a guard, `ValidationPipe` and TypeORM. Tell us if you would write something in another way.

The code for NestJS names what it injects, with `@Inject(TentsService)`, and gives each `ValidationPipe` its class with `expectedType`. Most people leave that to the types. The linter of this repository writes `import type` wherever it can, and then NestJS would not find them. Both ways are in its documentation, and it makes no difference for a request.

### What the apps do not do alike

- **Only ours** can undo a change, keeps events for jobs and live updates, takes files and searches. Some of it costs time in each request, also if nobody uses it.
- **Only ours** has a limit for the open address, set so high here that nobody reaches it.
- **An empty change** is no mistake in ours, and one in the other two.
- **Fastify** makes a text of a number in the input, as it does by default, and the other two refuse it.
- **NestJS** on Express works out an `ETag` for each answer, as it does by default.

### Numbers

They are not here yet.

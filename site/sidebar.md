# Documentation

For developers who know TypeScript and HTTP. Each page is about one thing and begins with the code.

## Start

- [Introduction](./introduction.md): what it is, and the same small app in NestJS and here
- [Getting started](./getting-started.md): from nothing to an app with data, a route and a test
- [What is not there yet](./not-there-yet.md): the gaps, and what you can do today

## Routes

- [Routes](./core/routes.md): address, input, answers, who may call, changing data

## Your code

- [Services](./core/services.md): code that routes and jobs share, with the rights of the caller
- [Clients and secrets](./core/clients-and-secrets.md): what is made once for the whole app, with its key
- [Actions](./core/actions.md): a change with a name, for routes, jobs, tests and REST
- [Hooks](./core/hooks.md): code before an action, also one that you did not write

## Data

- [Reading](./data/reading.md): find, count and add up records, conditions, pages of a list
- [Relations](./data/relations.md): records that belong together, from both sides

## Work that happens later

- [Jobs](./core/jobs.md): start, retry, change data, test, and find what failed

## Reference

- SDK: [`job`](./reference/sdk/job.md)
- Commands: [`fw-dev jobs`](./reference/cli/jobs.md)

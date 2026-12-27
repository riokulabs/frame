<!-- Made from the code by: node scripts/reference/write.ts. Change the code or scripts/reference/texts/, and run it. -->

# fw-dev create

## create

Make a new app in an empty folder, and print the commands that come next.

```sh
npx fw-dev create <folder> [options]
```

It writes files, runs no other program and connects to nothing.

| Option             | Needed | What it does                       |
| ------------------ | ------ | ---------------------------------- |
| `--engine <value>` | yes    | Its database: postgres or mariadb  |
| `--help`           | no     | Show this text                     |
| `--json`           | no     | Give the answer as one JSON object |

The folder has to be empty, or not there yet. [Getting started](../../getting-started.md) goes on from here.

## Related

- [All commands](./all.md), exit codes and `--json`

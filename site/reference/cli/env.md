<!-- Made from the code by: node scripts/reference/write.ts. Change the code or scripts/reference/texts/, and run it. -->

# fw-dev env

## env create

Write .env and .env.tests.json, for an app that somebody cloned.

```sh
npx fw-dev env create [options]
```

Both hold new passwords and keys, for this computer alone. It never writes over a file, and only where Git leaves both out. It runs no code of the app or a plugin, and connects to nothing.

| Option             | Needed | What it does                                                         |
| ------------------ | ------ | -------------------------------------------------------------------- |
| `--engine <value>` | yes    | Its database: postgres or mariadb                                    |
| `--app <value>`    | no     | The folder of the app, in place of the nearest one from here upwards |
| `--help`           | no     | Show this text                                                       |
| `--json`           | no     | Give the answer as one JSON object                                   |

For somebody who has cloned an app: Git holds neither of the two files.

## Related

- [All commands](./all.md), exit codes and `--json`

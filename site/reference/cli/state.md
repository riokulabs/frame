<!-- Made from the code by: node scripts/reference/write.ts. Change the code or scripts/reference/texts/, and run it. -->

# fw-dev state

## state

Say whether all is well with the app that runs in this folder: its database, its jobs and its log.

```sh
npx fw-dev state [options]
```

It asks each process of the app. If none runs, it looks at the database itself. It runs no code of the app or a plugin, but then it sends the password of the database to the host that the app names. The exit code is 0 only if all is well.

| Option          | Needed | What it does                                                         |
| --------------- | ------ | -------------------------------------------------------------------- |
| `--app <value>` | no     | The folder of the app, in place of the nearest one from here upwards |
| `--help`        | no     | Show this text                                                       |
| `--json`        | no     | Give the answer as one JSON object                                   |

Take the exit code for a check from outside: 0 only if all is well.

## Related

- [All commands](./all.md), exit codes and `--json`

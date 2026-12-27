<!-- Made from the code by: node scripts/reference/write.ts. Change the code or scripts/reference/texts/, and run it. -->

# fw-dev types

## types

Write the names of the collections for TypeScript, to .types.

```sh
npx fw-dev types [options]
```

For a build server, before it compiles the app: resolve, migrate plan and a start in development write them too. It runs no code of the app or a plugin, reads nothing from outside, and connects to nothing.

| Option          | Needed | What it does                                                         |
| --------------- | ------ | -------------------------------------------------------------------- |
| `--app <value>` | no     | The folder of the app, in place of the nearest one from here upwards |
| `--help`        | no     | Show this text                                                       |
| `--json`        | no     | Give the answer as one JSON object                                   |

## Related

- [All commands](./all.md), exit codes and `--json`

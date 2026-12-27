<!-- Made from the code by: node scripts/reference/write.ts. Change the code or scripts/reference/texts/, and run it. -->

# fw-dev resolve

## resolve

Choose the plugins of the app, and write its lock file.

```sh
npx fw-dev resolve [options]
```

It also writes the names of the collections for TypeScript, to .types. It runs no code of the app or a plugin, and connects to nothing.

| Option          | Needed | What it does                                                         |
| --------------- | ------ | -------------------------------------------------------------------- |
| `--app <value>` | no     | The folder of the app, in place of the nearest one from here upwards |
| `--help`        | no     | Show this text                                                       |
| `--json`        | no     | Give the answer as one JSON object                                   |

## Related

- [All commands](./all.md), exit codes and `--json`

<!-- Made from the code by: node scripts/reference/write.ts. Change the code or scripts/reference/texts/, and run it. -->

# fw-dev workspace

## workspace create

Make a workspace, in an app that serves many.

```sh
npx fw-dev workspace create [<name>] [options]
```

After a stop, the same command goes on where it was. Nobody is a member of a new workspace: member add makes the first one. It runs no code of the app or a plugin, but it sends the password of the database to the host that the app names.

| Option          | Needed | What it does                                                         |
| --------------- | ------ | -------------------------------------------------------------------- |
| `--app <value>` | no     | The folder of the app, in place of the nearest one from here upwards |
| `--help`        | no     | Show this text                                                       |
| `--json`        | no     | Give the answer as one JSON object                                   |

## Related

- [All commands](./all.md), exit codes and `--json`

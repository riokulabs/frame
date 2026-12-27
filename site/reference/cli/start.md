<!-- Made from the code by: node scripts/reference/write.ts. Change the code or scripts/reference/texts/, and run it. -->

# fw-dev start

## start

Start the app, and run it until it is stopped.

```sh
npx fw-dev start [options]
```

It runs the code of the app and its plugins, and sends the password of the database to the host that the app names. So start only an app that you trust. It never changes a table.

| Option          | Needed | What it does                                                         |
| --------------- | ------ | -------------------------------------------------------------------- |
| `--app <value>` | no     | The folder of the app, in place of the nearest one from here upwards |
| `--help`        | no     | Show this text                                                       |

For a server. Run `migrate expand` first: with a database that is behind, the app does not start. Stop it with Ctrl+C or the signal `SIGTERM`: requests and jobs that run have 30 seconds to end.

## Related

- [All commands](./all.md), exit codes and `--json`

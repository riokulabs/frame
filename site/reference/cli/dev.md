<!-- Made from the code by: node scripts/reference/write.ts. Change the code or scripts/reference/texts/, and run it. -->

# fw-dev dev

## dev

Run the app while you work on it, and start it again after each saved file.

```sh
npx fw-dev dev [options]
```

Until the new app is ready, the old one answers. If a file has a mistake, it says which, and the old one goes on. It runs only in development, with a database that runs already, and never changes a table. It runs the code of the app and its plugins, so use it only with an app that you trust.

| Option          | Needed | What it does                                                         |
| --------------- | ------ | -------------------------------------------------------------------- |
| `--app <value>` | no     | The folder of the app, in place of the nearest one from here upwards |
| `--help`        | no     | Show this text                                                       |

It shows a link that lets your browser in. The app answers only your own computer.

## Related

- [All commands](./all.md), exit codes and `--json`

<!-- Made from the code by: node scripts/reference/write.ts. Change the code or scripts/reference/texts/, and run it. -->

# fw-dev check

## check

Say whether the app holds together, without starting it.

```sh
npx fw-dev check [options]
```

It runs the code of the app and its plugins, so check only an app that you trust. It reads no value from outside the app, such as a variable, and connects to nothing.

| Option          | Needed | What it does                                                         |
| --------------- | ------ | -------------------------------------------------------------------- |
| `--app <value>` | no     | The folder of the app, in place of the nearest one from here upwards |
| `--help`        | no     | Show this text                                                       |
| `--json`        | no     | Give the answer as one JSON object                                   |

```text
The app holds together.
Not checked: values from outside the app, database
```

A warning does not change the exit code. Run it before each commit.

## Related

- [All commands](./all.md), exit codes and `--json`

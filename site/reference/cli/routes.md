<!-- Made from the code by: node scripts/reference/write.ts. Change the code or scripts/reference/texts/, and run it. -->

# fw-dev routes

## routes

Show the routes of the app, or the rules around one of them.

```sh
npx fw-dev routes [<route>] [options]
```

Behind the name can stand one route as in the code, such as "GET /hello/:name". Then its rules are shown, in the order in which they run. It runs the code of the app and its plugins, so use it only for an app that you trust.

| Option          | Needed | What it does                                                         |
| --------------- | ------ | -------------------------------------------------------------------- |
| `--app <value>` | no     | The folder of the app, in place of the nearest one from here upwards |
| `--help`        | no     | Show this text                                                       |
| `--json`        | no     | Give the answer as one JSON object                                   |

```text
GET /hello/:name in routes/hello.ts, for anyone, reads no records
GET /invoices/unpaid in routes/unpaid.ts, for every member
POST /invoices/:invoice/send in routes/send.ts, for members with the right "invoice.send"
```

It lists the routes of your app and those that plugins bring. A route that changes something is an action, and needs the right of its name. With `--json`, each has its name, its file and who may call it. If the app has a mistake, it says the same as `check`.

## Related

- [All commands](./all.md), exit codes and `--json`

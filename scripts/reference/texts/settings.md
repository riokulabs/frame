# Settings

The settings of the framework itself. Those of your app and of a plugin stand on their own pages.

You can write each of them in one of two ways:

- **as a variable,** such as `APP__CORE__PORT=8080`, on the server or in the file `.env` of the app
- **in `app.config.json`,** below `settings`: `{ "settings": { "core": { "port": 8080 } } }`

If a setting stands in several places, the first of these counts: a variable, `.env`, the file that `APP_SETTINGS_FILE` names, `app.config.json`. The settings `environment` and `proxies` cannot stand in `app.config.json`, because the same file runs on every server.

**In production, `.env` is not read** if a variable or the file of `APP_SETTINGS_FILE` says `production`. So a server gets its settings as variables or in that file.

**A secret is never written down as it is.** Write where it stands: `APP__CORE__APP_KEY=env:APP_KEY` for a variable, or `file:/run/secrets/app-key` for a file. A list is written as JSON: `APP__CORE__PROXIES=["127.0.0.1"]`.

`create` writes what an app needs for development. In production, the app also needs `host`, `publicUrl`, `appKey` and those of the database. It does not start without them, and names each one. `environment` can be missing there: then the app runs as in production.

---

## environment

`development` on your own computer, `test`, or `production` on a server. If it is not there, the app runs as in production.

## databaseEngine

Which database the app uses.

## databaseHost

The host of the database.

## databasePort

The port of the database. Without it, the usual one: 5432 or 3306.

## databaseName

The name of the database with the records.

## workspaces

Whether the app serves one company or several.

## controlDatabaseName

The second database of an app for several companies, with their list and the accounts of all people. Needed with `many`.

## databaseUser

The account with which the app opens the database. It can read and write records, and change no table.

## databasePassword

The password of that account.

## databaseMigrationUser

The account that may change tables. Only the commands that work on the database use it. Without it, they take `databaseUser`.

## databaseMigrationPassword

The password of the account for migrations. A running app never reads it.

## databaseTls

Whether the connection to the database is encrypted. Write `false` only for a database on the same computer.

## databaseCa

The certificate of whoever signed that of the database, if Node.js does not know them.

## databaseConnections

How many connections each running app opens at most. All apps together have to stay below what the database allows. With several `processes`, they share this number. If you do not set it, each of them has 10.

## databaseStatements

How statements are kept for the next time. For the search for a fault only: it goes away with the first release.

## databaseAppHost

Only for MariaDB: the host from which the account of the app connects, as its name in MariaDB has it.

## appKey

The key from which the app makes its seals, such as those of cookies. At least 32 bytes: `openssl rand -base64 32`. All servers of an app need the same one. In development, the app makes one by itself.

## host

The address of this computer at which the app listens. In production it has to be there: `0.0.0.0` for all. In development it is `127.0.0.1`, and only your own computer gets in.

## port

The port at which the app listens.

## proxies

The programs in front of the app, such as nginx. What they say about the sender of a request counts. Name only them, and never a network with people in it: each of them could choose the address that counts as theirs.

## publicUrl

The address at which people reach the app. Links in answers begin with it. In production it has to be there, with `https://`.

## allowOrigins

The addresses of other websites whose pages may use the app, such as `["https://shop.example.com"]`. See [a page at another address](../people/signing-in.md#a-page-at-another-address).

## bodyLimit

How many bytes the body of a request can have: 1 MiB without it, and 16 MiB at most.

## workspaceHost

For several companies: the first part of the host names the company, so `acme.example.com` is `acme`.

## workspaceHeader

Whether a request can name the company in the header `X-Workspace`. Switch it on only if a program in front of the app sets this header.

## jobPlaces

How many jobs each running app works on at once. With 0, it works on none, and another one has to. With several `processes`, they share this number. If you do not set it, each of them has 5.

## processes

How many processes [`start`](./cli/start.md) runs behind one port, in production. Each uses one processor. See [Use every processor](../online/processes.md).

## requestsAtOnce

How many requests each running app has in progress at once. The next one gets 503 `system.busy` at once. With several `processes`, they share this number. If you do not set it, each of them has 1000.

## slowMs

From how many milliseconds on a request is slow. The [log](../online/logs.md#slow-requests) then has a line that says where the time went.

## signUp

Whether strangers can sign up. In production, the log says so at each start.

## signUpRole

The role of whoever signs in and is no member yet. Without it, somebody has to make them one.

## failuresPerNetwork

How often signing in can fail from one network in 15 minutes, before it has to wait.

## signUpsPerNetwork

How many people can ask to sign up from one network in an hour.

## keepHistory

How long the history of a record shows who changed which field, and when. What is older is in no answer.

## keepValues

How long the history of a record shows the old and new values. Never longer than `keepHistory`, so whoever shortens that one may have to shorten this one too.

## telemetry

Whether what the app measures goes to the address in `OTEL_EXPORTER_OTLP_ENDPOINT`. With `false`, nothing leaves the computer, whatever address a platform has set.

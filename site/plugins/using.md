# Use a plugin

A plugin is a package that adds something to your app: records of its own, addresses, a check before an action. It says in a file what it brings and what it wants to do with your data, and you say yes or no in `app.config.json`.

```json
{
  "app": "my-app",
  "plugins": ["@unpublished/edge-rest", "@unpublished/auth-better", "limits"],
  "providers": { "core.auth": "@unpublished/auth-better" },
  "mayUse": { "limits": ["invoice.read"] },
  "settings": { "limits": { "most": 5 } }
}
```

This app has three. `limits` stops a customer from having too many open invoices: the page [Hooks and jobs of a plugin](./hooks-and-jobs.md) shows its code. Your app may let it read invoices, and allows 5 of them.

## Whom you have to trust

**Enable only a plugin whose author you trust, whatever it asks for.** Its code runs inside your app, with nothing around it. It can do all that your app can: read the password of the database, and with it every record, without any yes.

What it asks for is still worth reading. Your yes holds a plugin that keeps to the rules, it catches mistakes, and it shows what the author means to do. It stops no attack.

## Add one

There is no release on npm yet, so a plugin is a folder, such as `plugins/limits/`. The app looks for it where Node.js looks for packages. In a clone of the framework, make a link:

```sh
mkdir -p node_modules && ln -s ../plugins/limits node_modules/limits
```

Then name it in `plugins`, and write down what was found:

```sh
npx fw-dev resolve
npx fw-dev migrate plan
npx fw-dev migrate finish --name=limits
npx fw-dev migrate expand
npx fw-dev check
```

`resolve` writes `plugins.lock.json`: each plugin with its version and all that it says about itself. Commit it. The three lines with `migrate` are for a plugin that brings records.

## Say what it may do

What belongs to the plugin needs no yes. What it asks for of yours does, and the app does not start without it:

```text
error access.needs_yes
  This plugin asks for the right "invoice.read", which belongs to the app. If the app allows it, this plugin, also in later versions, could read every field of all records of invoice.
  Where: limits: plugin.manifest.json: runsAs.grants[0]
  Fix: add it under "mayUse" for "limits" in app.config.json, or take the plugin out.
```

| In `app.config.json` | You name                        | It lets the plugin                                                                |
| -------------------- | ------------------------------- | --------------------------------------------------------------------------------- |
| `mayUse`             | a right: `"invoice.read"`       | Use this right, in its hooks and jobs too                                         |
| `mayWrite`           | a collection: `"invoice"`       | Create, change and delete all its records, with every field, in its own actions   |
| `mayHear`            | an event: `"invoice.disputed"`  | Follow this event, which an action of yours names                                 |
| `mayHold`            | a collection: `"invoice"`       | Keep you from deleting an invoice, as long as a record of the plugin points to it |
| `mayOpen`            | an address: `"GET /board/open"` | Answer strangers there, take signed messages, or read with its own role           |

- **Not everything asks.** An action of the plugin can read what the person who runs it may read, also salaries, without any line here, and `check` does not mention it. To change something of yours, it does need `mayWrite`. See [what a plugin may do](./rights.md#an-action-reads-without-a-yes).
- **A yes is wide.** The plugin may ask for one field today. Your yes is for the right itself, and for later versions too.
- **You cannot agree to a part.** If you do not want what it asks for, take the plugin out.
- **All of them go by the name of the package,** which can differ from its key. `settings` goes by the key.
- **A yes in `mayUse` or `mayWrite` that nobody needs any more says nothing.** So when you take a plugin out, take its yes out too.

`mayOpen` says the same as the route of the plugin, and nothing less:

```json
{ "mayOpen": { "board": { "GET /board/open": { "from": "anyone", "runsAs": true } } } }
```

Until then the route is closed, and `check` shows the line to write.

## Who may use it

Nobody, at first. Its records and actions need a right as yours do, so name them in a role:

```ts
allow(["board.notice.read", "board.notice.create"]);
```

**The right to an action of a plugin can be more than it looks.** If you have allowed the plugin to change your invoices, everybody with this right changes them through it, also if they may not do that themselves. See [what a plugin may do](./rights.md#change-something-of-the-app).

`npx fw-dev routes` lists the addresses that it brings. Put a [rule](../routes/around.md) around them, or [replace or remove](../routes/ready-made.md) one: they are changed like all ready-made addresses.

**A [restriction](../people/restrictions.md) of yours holds for every plugin,** whatever you have allowed it.

## Settings

A plugin says which settings it takes. They stand in `app.config.json`, or in a variable, which wins:

```sh
APP__LIMITS__MOST=10
```

The key of the plugin and the name of the setting are written in capitals. For a secret, write where it is, and never the secret itself: `"env:SURVEY_SECRET"`. See [Settings and secrets](../online/settings.md).

## An update

The app does not start if a plugin is not what the lock file says. That is the moment to read what has changed:

```text
error app.lock_mismatch
  The app is not what its lock file records.
  limits: version was "1.0.0", is "1.1.0"
  limits: runsAs["grants"][0]["fields"] now has "total"
  Where: plugins.lock.json
  Fix: if you want this, lock the app and commit the file. Otherwise install what it records.
```

If you agree, run `npx fw-dev resolve` and commit the file.

- **This is the only time that you are told.** You have said yes to `invoice.read`, so nobody asks again when the plugin wants one more field.
- **A line that says that something is gone can mean more rights.** A grant without its `fields` is for every field.
- **What an action writes is not in this list.** Look at the code, if it matters to you.
- **Changed code with the same version is not noticed.** For a folder in your repository, Git shows it.

## Take one out

Take its name out of `plugins`, and its lines out of `providers`, `settings` and the four lists. Then run `resolve` and the three `migrate` lines again. **Its records stay in the database,** and nobody sees them. If the plugin comes back, they are there again.

Take its rights out of your roles too: a role that names a right that is not there stops the start.

## Errors

| `code`                     | When                                      | What to do                                       |
| -------------------------- | ----------------------------------------- | ------------------------------------------------ |
| `plugin.not_installed`     | There is no package of this name          | Install it, or make the link                     |
| `app.lock_mismatch`        | It is not what the lock file says         | See [above](#an-update)                          |
| `access.needs_yes`         | It asks for a right to something of yours | `mayUse`, or take it out                         |
| `action.write_not_allowed` | It writes one of your collections         | `mayWrite`, or take it out                       |
| `route.closed`             | A warning: one of its addresses is closed | `mayOpen`, if you want it                        |
| `settings.missing`         | It needs a setting that has no value      | Write it, or the variable that the message names |
| `plugin.several_providers` | Two plugins do the same job               | Choose one in `providers`                        |
| `plugin.manifest_mismatch` | Its code and its description differ       | Only its author can repair that                  |

## Coming from NestJS

| NestJS                                   | Here                                                           |
| ---------------------------------------- | -------------------------------------------------------------- |
| `imports: [LimitsModule.forRoot({ … })]` | `plugins` and `settings` in `app.config.json`                  |
| A package can use every provider         | It says what it needs, and you say yes                         |
| Entities of a package                    | Its `schema/`, with migrations and history as for your records |

## Related

- [Write a plugin](./writing.md) · [What a plugin may do](./rights.md)
- [What is not there yet](../not-there-yet.md#plugins)

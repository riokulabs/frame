<!-- Made from the code by: node scripts/reference/write.ts. Change the code or scripts/reference/texts/, and run it. -->

# fw-dev member

## member add

Add a member with roles to a workspace, and print the ID that --as takes.

```sh
npx fw-dev member add [options]
```

With --address, it lets in the person who signed up with it. If they are a member already, they get those of the roles that they lack. This works in production too, also for the first owner. Without it, nobody can sign in as this member: it is for trying out what a role may do, each run makes a new one, and it works only with a database for development. It runs the code of the app and its plugins, and sends the password of the database to the host that the app names, so use it only with an app that you trust.

| Option                | Needed | What it does                                                                    |
| --------------------- | ------ | ------------------------------------------------------------------------------- |
| `--roles <value>`     | yes    | The names of its roles, with a comma between two, such as core.owner,agent      |
| `--address <value>`   | no     | The address with which this person has signed up                                |
| `--name <value>`      | no     | How the member is called                                                        |
| `--workspace <value>` | no     | The name or the ID of the workspace. It may be left out if the app has only one |
| `--app <value>`       | no     | The folder of the app, in place of the nearest one from here upwards            |
| `--help`              | no     | Show this text                                                                  |
| `--json`              | no     | Give the answer as one JSON object                                              |

```sh
npx fw-dev member add --address=ana@example.com --roles=accountant
```

The role `core.owner` is built in. It gives and takes the roles of others, and opens no record.

## Related

- [All commands](./all.md), exit codes and `--json`

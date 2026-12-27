<!-- Made from the code by: node scripts/reference/write.ts. Change the code or scripts/reference/texts/, and run it. -->

# fw-dev key

## key new

Make a new key for the seals of tokens, while the app runs.

```sh
npx fw-dev key new [<tokens>] [options]
```

No token has to be replaced: the old key goes on for 373 days, until no token can need it. If a key has leaked, --old-ends=now ends all older ones at once. It runs no code of the app or a plugin, but it sends the password of the database to the host that the app names. It never shows a key.

| Option               | Needed | What it does                                                                          |
| -------------------- | ------ | ------------------------------------------------------------------------------------- |
| `--old-ends <value>` | no     | `now` ends the older keys at once, and every token of the app with them               |
| `--target <value>`   | no     | The name of the database, for --old-ends=now without a person, as desk@localhost:5432 |
| `--app <value>`      | no     | The folder of the app, in place of the nearest one from here upwards                  |
| `--help`             | no     | Show this text                                                                        |
| `--json`             | no     | Give the answer as one JSON object                                                    |

Write `tokens` behind it: `npx fw-dev key new tokens`. Without this word, the command does nothing. There is no other key that it could make.

## Related

- [All commands](./all.md), exit codes and `--json`

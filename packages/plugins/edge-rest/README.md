# edge-rest

The plugin `rest`: each action and each collection of an app gets an address over HTTP, by fixed rules. It runs actions, and reads one record or a list. The addresses for totals (`.totals`) and for a dry run (`.try`) still say that they do not exist.

- `off`: names of actions, such as `ticket.delete`, and `<collection>.read` for reading a collection. What stands there has no address.

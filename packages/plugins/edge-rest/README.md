# edge-rest

The plugin `rest`: each action and each collection of an app gets an address over HTTP, by fixed rules. So far it only runs actions: the addresses for reading and for a dry run say that they do not exist.

- `off`: names of actions, such as `ticket.delete`, and `<collection>.read` for reading a collection. What stands there has no address.

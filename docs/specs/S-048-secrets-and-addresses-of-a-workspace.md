# S-048: Secrets and addresses of a workspace

Status: accepted

**Stage: APIs and sign-in.** It builds on S-046. TRU-01, TRU-03, CON-11 and CON-13 are only Recommended.

## Purpose

Acme wants its mail to go out through its own account. Today the password travels by mail to the operator.

A **secret** is a setting that nobody can read again. The **address** is every setting that says where a plugin connects to, so a host
and also its port. A plugin says which these are (S-046), and all of them count as one. Address and secrets together are its **account**
(S-046): the operator's, or the workspace's own, never a mix. A workspace has its own as soon as it saves an address or a secret, and
until it gives it up, which deletes all of them. A stopped secret is not enough for that.

In the examples, `mail-a` opens `sender`, `host` and `port` (its address) and `password` (a secret) to workspaces. Olga owns Acme, and
Ben is an administrator there. Birch is another workspace.

Follows TRU-01, TRU-03, CON-11, CON-13, FND-05, CON-16, S-010, S-012, S-024, S-042 and S-046.

## Stories

### S-048.1: Type in a secret

As an administrator, I can enter a password myself, so that it passes through nobody's hands.

Acceptance criteria:

- Given Ben saved the password, when anybody looks, also Olga or the operator, then they see that it is set, by whom and when, and no
  part of it, not even its last characters
- Given he may change settings, but not secrets, when he saves a secret or changes an address, then it fails with `access.denied`: the
  next password would go to that address
- Given Olga types in a password, when she saves it, then she first sees to which address it will go, and who set that. If she enters a
  new address with it, that is the one. If a saved address was changed in the meantime, saving fails with `data.version_conflict`
- Given Ben last proved who he is more than 10 minutes ago, when he saves a secret or changes an address, then it fails with `auth.step_up_required`. Stopping a secret needs no such proof. A
  token whose rights name it (below) is not asked
- Given an agent, when it changes a secret or an address, then it fails with `access.person_only`. A token may do so if its rights name
  it. Otherwise it gets `auth.missing_scope`. Both come before the errors of S-046, `auth.step_up_required` after `access.denied`, and `address.not_allowed` after
  `settings.invalid_value`
- Given a marked text as the password, when it is saved, used and refused, then it is in no answer, error, log, history, event, job,
  held request, dry run or export
- Given somebody copies the stored password to Birch in the database, when it is used there, then it fails with
  `settings.secret_unreadable`
- Given Ben saves a new password, when the next mail goes out, then only the new one is used. To check what comes in, the old one counts
  for 24 more hours
- Given he stops a secret, when anything uses it next, also a running job, then it fails with `settings.not_set_up`, on every server.
  The old one ends too. The operator's account does not step in, also if this secret was all that Acme had

### S-048.2: Send a secret only where it belongs

As an operator, I can let workspaces choose an address, so that none reaches my network or my accounts.

Acceptance criteria:

- Given Ben sets the address to `localhost`, `169.254.169.254`, another address inside a network, or a name that leads to one, when he
  saves, then it fails with `address.not_allowed`
- Given the way to an address is not encrypted, or the other side cannot prove that it is the one that was named, when `mail-a` connects for Acme, then nothing is sent, also no password. An address
  that itself says that it is not encrypted, such as one with `http`, fails with `address.not_allowed` when it is saved. Only the operator can allow one by name (S-057.6)
- Given a name that leads inside only later, or a value that its plugin wrongly calls no address, when `mail-a` connects for Acme, then
  it fails with the same code, and nothing is sent. If the other side points to another address, nothing goes there
- Given Acme has a password, when `host` or `port` is changed, then the password is deleted and has to be typed in again, unless the
  same save has a new one
- Given the operator shared `host`, `port` and `password`, when Acme sets only `port`, then none of the operator's three counts for Acme
  any more, also if one of them is not open to workspaces, and `host` and `password` are not set up. A default that the plugin gives for
  `host` does count, so with some services a workspace types in only its key
- Given Acme uses the operator's account, when Olga saves `host`, `port`, `password` and `sender` together, then all four are saved:
  with them, Acme has its own account, and there `sender` needs no leave of the operator. If Acme gives up that account, its values that
  the operator did not allow on the shared one are deleted
- Given Acme has its own account and the app closes `host`, when `mail-a` sends for Acme, then it fails with `settings.not_set_up`: the
  password of Acme goes to no other address, and its mail through no other account
- Given Ben tries out the connection, when it ends, after at most 15 seconds, then he hears that it worked, or: address not allowed, no
  connection, sign-in refused. No text of the other side is shown. After 10 tries in an hour, Acme gets `limit.exceeded` until the hour
  is over
- Given Acme has its own account or none, when a mail goes out with which one can sign in, such as for a new password, then it uses the
  operator's, whether or not that is shared: a user can belong to other workspaces too. It carries nothing that Acme set, also no
  `sender` and no `signature`, whichever account Acme uses. Otherwise Acme could put its own text under a genuine mail. If the operator
  gave none, it fails with `settings.not_set_up`, and never goes through Acme's

### S-048.3: Keep apart, and leave nothing behind

As an operator, I can rely on each account staying with its workspace, so that none uses the account of another.

Acceptance criteria:

- Given any provider, when Acme and Birch use it at the same moment, then each gets its own account, also on connections that stay open.
  The test of S-010 checks this
- Given a plugin was disabled, when 30 days have passed, then its secrets are deleted. Until then nothing uses them, and they count
  again if the same package comes back. Another package with the same key gets none, unless the operator says yes to it (S-065.3)
- Given Acme is deleted for good, when that is done, then its secrets are gone. A copy of Acme has none, and does not use the operator's
  until the operator says so

## Limits

- Only the operator can allow an address inside a network, always with its port.
- Code of a plugin can go around these rules (FND-05). So the network should block the way inside too.
- Backups hold secrets, encrypted, with the key elsewhere (TRU-03). Without the key, each has to be typed in again.

## Both databases

No difference.

## Not included

- The page for settings (S-046), and who gets a right (S-042).
- Accounts that one connects by signing in at the other service.

## Open questions

None.

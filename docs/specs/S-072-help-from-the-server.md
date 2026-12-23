# S-072: Help from the server when nobody can get in

Status: accepted

Decisions used: DEV-01, CON-16 (Agreed); DEV-03, SHR-02, TRU-01 (Recommended)

**One story waits:** S-072.2 rests on signing in, whose specs wait for a test (Q-IDN-2). Nobody builds it before. The rest does not depend on it.

## Purpose

Nobody at Acme can sign in, and Olga calls. Mara is the **operator**: she runs the app and has access to its server. She cannot sign in either, and must not have to change tables by hand.

Other specs promise her five things for such a moment. This one says how all of them behave: she asks on the server, with commands that need no sign-in. The rules for every command are those of S-032. The **target** is the database that a command changes.

## Stories

### S-072.1: Ask how it stands

As an operator, I can ask on the server whether all is well, so that I know what to do while Olga is on the phone.

Acceptance criteria:

- Given nobody can sign in, when Mara asks for the state, then she gets the one of S-057.2, also when a database is down or no server of the app runs. What only a running server knows is `unknown` then
- Given the app does not start, because a plugin fails or a value from outside is missing or wrong, when she asks for the state, or uses a command of S-072.3, then it works all the same: no code of a plugin runs, and she needs only the values with which one reaches the database. If one of those is missing, it fails with `settings.missing`, which names it
- Given Acme, when she asks what was set there, then she sees each setting that has a value of Acme and each limit that she or Acme set, by whom and when. Of a setting she sees no value.
  Of a limit she sees it
- Given a workspace that does not exist, when she names it, then it fails with `workspace.not_found`, and nothing changes

### S-072.2: Let one named person in

As an operator, I can let the first person in, so that a new app has an owner and no open door.

Acceptance criteria:

- Given a new app, when Mara names Olga's address, then she gets the link of S-059.1. Where more workspaces are allowed, it is for the system workspace, and she hears which of the two it is
- Given the workspace that it would be for has an owner, or the system workspace a member, when she asks for a link, then it fails with `access.owner_exists`, and nothing changes. So this is no way into a workspace that is in use
- Given the app runs in production and has no address for people that begins with `https` (S-057.5), when she asks for a link, then it fails with `security.unsafe_start`, and there is no link
- Given nobody is at the terminal, when a program asks for a link, then an option has to say that the answer may hold one. Without it, the command ends with 3, and there is no link: the answer of a build server is often kept for many to read
- Given a link was made, when anybody reads the log, the history or the state, then it is not there. The history says that one was made, for which address and when

### S-072.3: Take away what shuts them out

As an operator, I can take one wrong value away from Acme, so that its people can work again and Birch notices nothing.

Acceptance criteria:

- Given a setting of Acme shuts everyone out, when Mara takes it away, then they can get in without a new start, as if Acme had never set it (S-046.2)
- Given Mara gave Acme 2,000 requests per minute and Olga made it 5, when Mara takes a limit away, then she has to say whose, the operator's or Acme's, and only that one goes. The command says which limit counts then. Without Olga's, 2,000 count again, on every server after a minute at most. Without Mara's, the normal one counts, or Olga's if it is stricter (S-056.3)
- Given a part of an account of Acme, such as its `host`, when she takes it away, then the same happens as when Acme does it itself (S-048.2). Without its `host` or `port`, the password is deleted too, so it goes to no other address, also to no default of the plugin. While Acme still has an address or a secret of its own there, sending fails with `settings.not_set_up`. If none is left, Acme has given up its account, and the operator's counts only if it is shared (S-046.2)
- Given a setting, when she takes its value away, then it is gone for good, and nobody sees it. So the command asks as S-032.4 says, also in production: it names the target, Acme, the setting and all that goes with it, such as the password, and she types the name of the target. With the
  option to try it, nothing changes. A limit can be given again, so there she is not asked
- Given somebody changed the value after the command showed what it will take away, when she says yes, then it fails with `data.version_conflict`, and the new value stays
- Given there is no value to take away, when she tries, then it succeeds, says so, and changes nothing. A name that no setting or limit has fails with `settings.unknown` or `limit.unknown`
- Given the database cannot be reached, or fails meanwhile, when she takes something away, then she gets the answer of S-052.1, and either all of it was done or nothing

### S-072.4: See afterwards what was done

As an owner of a workspace, I can see what was done from the server, so that help is no secret way in.

Acceptance criteria:

- Given Mara changed anything in Acme with these commands, when Olga reads the history, then it says "command line", the name of Mara's account on the server, what was done and when. It never names a member
- Given any of these commands, when it ends, then Mara has read no record of Acme, and has no membership and no right that she did not have before
- Given somebody asks for the same over the network, also from the same computer, when the request arrives, then none of this is there

## Limits

- **Who may do this:** whoever can read the settings and secrets of the app on its server. They could change the database without these commands too. An agent at such a terminal can do the same.
- **The name of the account** on the server is a hint and no proof: in a container it is often the same for everybody.
- **If several errors apply,** those of S-032 come first, then `settings.missing`, `workspace.not_found`, `settings.unknown` or `limit.unknown`, `access.owner_exists`, `security.unsafe_start`, and `data.version_conflict` last.
- **A value that protected something** can be taken away too. The history is what shows it.

## Both databases

The answers are the same.

## Not included

- An owner who has lost every way to sign in. That belongs to signing in.
- Shutting a person out of every workspace at once (S-042.2).
- Creating workspaces, setting a value or raising a limit from the server.
- Turning a plugin on or off for a workspace, and taking away a role or a restriction. Neither keeps an owner from signing in.
- Whether the app would start safely: the check says that (S-032.1).

## Open questions

None.

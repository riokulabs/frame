# S-043: Let another program work with the app

Status: accepted

## Purpose

Another company builds a website that opens tickets by itself, in another language, from what the app says about itself.

REST is the first way to run actions (S-022) and read records from outside. The **description** says, in a published
standard, what a program can ask for and what it gets back. The example is `ticket` of RFC 1, and Web, a program that may create
and read its own tickets.

Follows CON-01, CON-02, CON-03, CON-05, CON-06, CON-07, CON-16, CON-17, BEH-01, S-022, S-025 and RFC 6, which has the addresses and errors.

## Stories

### S-043.1: Build from the description

As an app developer, I can hand out a description that is always right, so that nobody has to ask me.

Acceptance criteria:

- Given the app with the plugin `csat`, when I make the description, then it has every action that can run outside the system workspace, and the reading of every
  collection, each with its address, summary, input, output and possible errors
- Given a client that a common tool for another language made from the description alone, when it creates, lists and reads a
  ticket, then all three succeed
- Given an action that I keep off REST, when I make the description, then it is not in it, and its address does not exist
- Given a member with the right to read the description, when they ask the running app for it, then they get the whole description, the
  same for each of them. It never holds records, settings or secrets
- Given a member without that right, when they ask, then it fails with `access.denied`
- Given anyone who is no member of Acme, when they ask at the address of Acme, and then at one of a workspace that does not exist, then
  both answers are the same (S-024). Only if the operator allowed by name that
  the description can be read without signing in (S-057.6), then everybody gets it. It says nothing of which workspaces there are

### S-043.2: Get no other rights

As an app developer, I can open a way in without writing its access rules, so that it is no back door.

Acceptance criteria:

- Given any action and any person, when it is run over REST and from the code of the app, then both give the same result or
  error code
- Given a ticket that Web may not read, when it asks for it, then it gets `data.not_found`, as for an ID that nobody has
- Given such a ticket, when Web asks for a list, then neither the records nor the total include it
- Given Ben is signed in with his browser, when a page of another website sends a change from there, in whatever form, then it fails with
  `auth.cross_site`, and nothing is saved. It works from the addresses that I allow

### S-043.3: Hear what is wrong

As an app developer, I can let the other company find its own mistakes, so that nothing is lost in silence.

Acceptance criteria:

- Given a misspelled field `subjct`, when Web creates a ticket, then it fails with `input.invalid`, which names the field, and no
  ticket is saved
- Given `number` in the input, or the text `"5"` for a whole number, when Web sends it, then it fails in the same way: nothing is
  dropped or converted
- Given two mistakes, when Web sends them, then one answer names both, and repeats no refused value
- Given an unknown word in the address of a list, such as `fliter`, a wrong value there, such as `limit=abc`, or a body that cannot be read, when Web sends it, then it fails with
  `request.invalid`, which says where, and repeats no part of what was sent except the unknown word
- Given a change that replaces a value without the version that was read, when it is sent, then it fails with `data.version_required`. With an
  old version, it fails with `data.version_conflict`, and nothing is saved
- Given the app itself has a fault, when Web gets the answer, then it holds a code and a number for the log, and nothing of the code,
  the database or the settings

### S-043.4: Ask twice, do it once

As an app developer, I can let a program repeat a request after a broken line, so that nobody gets two tickets.

Acceptance criteria:

- Given Web created a ticket with a repeat key, when it sends the same again within 24 hours, then it gets the first answer, and there
  is one ticket. If both arrive at once, the second may get `request.in_progress` instead
- Given the same key with another input, when it is sent, then it fails with `request.key_reused`
- Given the first try saved nothing, when it is repeated, then it runs
- Given another caller uses the same key, when it sends its request, then that runs, and shows nothing of the first. Each token and each
  agent is a caller of its own, also when they belong to one person. A person in the browser is one caller
- Given the first answer held a secret that is shown once, when the request is repeated, then it fails with
  `request.replay_unavailable`, does not run again, and the secret was not kept
- Given Web lost the right to the action, when it repeats a request, then it gets `access.denied`, not the old answer

### S-043.5: Know what would break somebody

As an app developer, I hear before a release what would break a program, so that I can avoid it.

Acceptance criteria:

- Given the description that was last accepted, when I check the project after a change, then it fails with `api.breaking_change`, which
  names each change, if a request that was right before would now fail or go to another address, or if an answer could hold
  something that the old description excluded
- Given each of these alone, when I check, then it fails: a field, action or collection is removed, renamed or kept off REST; the plural of
  a collection changes; an input becomes required, changes its type or allows fewer values; a field of an answer changes its type, can
  now be empty, or has a new option
- Given a new action, collection, optional input or field of an answer, or one breaking change that I accepted, when I check, then it
  passes. A changed role or restriction is not in the description, so the check does not find it

### S-043.6: Ask a question with several parts

As an app developer, I can let a program ask for "open or urgent, and of a customer in Berlin", so that it need not load everything and search by itself.

Acceptance criteria:

- Given any question that S-050 allows, when Web sends it, then it gets the same tickets, order and count as the code of the app would
  get with the rights of Web, and a mark that leads to the same next page
- Given a misspelled field, or a comparison that its type does not allow, when Web sends it, then it fails with `input.invalid`, as in S-050. So does
  one with a part that nobody knows. A question that cannot be read at all fails with `request.invalid`. Both say where, and repeat no value
- Given a question, when it is sent, then nothing is changed, and it can be sent again without a repeat key
- Given it asks for the mail address of a person, when the logs of the app are read, then the address is not in them, and it never stands in the address of
  the request
- Given a program, or something on the way to the app, that does not know the kind of request that the standard has for this, when it uses the second
  way that the description names, then the answer is the same
- Given a page of another website sends a question from Ben's browser, when it arrives, then it fails with `auth.cross_site`, whichever of the two ways it uses

## Limits

- **A list** has 25 records by default and at most 200 (RFC 6). Asking for more gives `data.query_too_large`, as in S-050. The answer says how to get the
  next ones.
- **A repeat key** counts for 24 hours, for one workspace, one caller and one action. It has at most 190 characters (RFC 2), and `K1` and `k1` are two keys. A longer one gives
  `request.invalid`, and is never cut.
- **A body** has at most 1 MB, and an app can allow up to 16 MB. A larger one gives `request.too_large`, and the rest is not read.

## Both databases

No difference.

## Not included

- Keeping an old name in use after a change, and saving a question under a name.
- Telling a program that something happened (S-060), signing in, and limits on the number of requests (S-056).
- Other protocols, and access for AI assistants.

## Open questions

None.

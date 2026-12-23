# S-062: Look at it, then let it out

Status: accepted

Decisions used: AUT-01, AUT-03, BEH-03, CON-16 (Agreed); DAT-12, DAT-22, DAT-40, EVO-07 (Recommended); DAT-23 (Needs a test)

**Waits for a design of its own, and nobody builds it before.** [RFC 44](../rfcs/0044-drafts-and-languages.md) has separate rights to read, write and publish
drafts, which this stands on. It leaves out what comes here: rights for one language or for one's own drafts, a second person, and a set time. What
speaks of a change set also waits for the test of DAT-23, as in S-026.

## Purpose

The sale starts on Friday at 8. Until then only some may see it, a second person has to look at it, and nobody wants to get up for it.

S-026 says what a **draft**, a **reader** and a **change set** are, and how a set becomes public in one step. That is part of the framework. The rules around it come
from a plugin that provides `content.drafts`: who has to look first, and at which time a set goes out. An app can use another one.

In the examples, Eva may write and publish pages, Olga too. Tom translates into German. Web is the program of the public website.

## Stories

### S-062.1: Say who may work on drafts

As an administrator, I can give somebody drafts, or one language of them, so that unfinished work reaches only those who need it.

Acceptance criteria:

- Given a role says nothing about drafts, when its holder reads, lists, counts or searches pages, then they get what a reader gets (S-026.1)
- Given reading drafts, writing drafts and publishing, when a role is made, then it can have each of them without the others, except that
  writing and publishing include reading the same ones. Each can hold for all drafts, or only for those that its holder began
- Given Tom's role holds for drafts in German, when he saves a French text, or a field that is the same in all languages, such as the price, then it fails with
  `access.denied`. He reads French and English as a reader does
- Given somebody changes the public version directly, without a draft, when they do so, then they need the right to publish
- Given Tim may publish the `title` of pages of team Blue and nothing else, when a draft also changes the price, or belongs to another team, and he publishes it, agrees
  to it or sets a time, then it fails with `access.denied`, which names the fields that he may read. So nobody lets out what they may not publish
- Given a public page is taken offline or deleted, when somebody does so, directly or with a set, then they need the right to publish all its fields. For deleting, they need the right to that as well
- Given Ben may not publish pages, when he gives a role that may, then it fails with `access.not_held` (S-042.1)
- Given a release turns on drafts for `page`, when it runs, then every page is public as before. Roles that could change pages can write drafts and publish
  them, but only the same fields of the same pages as before. Roles that could only read see no drafts, and the plan of the migration names both

### S-062.2: Let a second person look

As an owner, I can ask for a second pair of eyes, so that no wrong price gets out.

Acceptance criteria:

- Given `page` needs a second person, when Eva checks a set in which nobody else agreed to a page, then the check names that page, and publishing fails with
  `publish.not_ready`
- Given Olga may publish this page and did not change its draft, when she agrees, then that counts for exactly what she saw. When anybody changes the
  draft afterwards, or Olga may no longer publish the page, her yes is gone, and Eva finds that in her list. That a page goes offline or is
  deleted needs a yes in the same way
- Given Eva, her agent or her token changed the draft since it was last public, when she agrees to it herself, or an agent or a token does, then it fails with
  `publish.needs_other_person`
- Given Olga does not agree, when she says why, then the draft stays as it is, and whoever may read it sees her reason
- Given somebody tries another way, such as changing the public page directly, restoring an earlier version, a set time, an agent, a job, another
  plugin, or deleting a category that takes its public pages along, when nobody else agreed, then it fails with `publish.not_ready`, and nothing changes for readers. Only taking back a set needs no second person: it brings back what was public
- Given the rule itself fails or takes longer than a hook may (S-051), when somebody publishes, then it fails with `action.hook_failed` (S-051.3), and nothing is published
- Given the app asks for a second person, when somebody in a workspace turns that off, or turns off this plugin for the workspace, then it fails with `settings.operator_only` (S-046.1), whoever they
  are. A workspace can ask for one where the app does not
- Given a workspace asked for a second person itself, when somebody turns that off, or turns off this plugin for the workspace, then they need a right of its own, which neither publishing nor changing settings nor turning plugins on and off
  includes. Without it, both fail with `access.denied`. The history shows who turned it off or on, and when. An agent, a token or an account for a service
  gets `access.person_only` (S-042.2)

### S-062.3: Let it out at the right time

As a member, I can say when a set becomes public, so that nobody has to be awake for it.

Acceptance criteria:

- Given a set that passes the check, when Eva sets Friday, 8:00, then it becomes public within a minute after that, and never before. The time counts in
  the zone that she named, or that of the workspace
- Given a time in the past, or one that the clock skips or shows twice on that day, when she sets it, then it fails with `input.invalid`
- Given the time has come, when the set goes out, then it is checked again, with the rights that Eva has at that
  moment (S-026.3, S-035.4). If somebody else moved the time, theirs count and no longer Eva's. If anything stands in the way,
  then nothing is published, it is not tried again by itself, and Eva and everybody who may publish the set find it in their list with the reason
- Given another set is being published just then, when the time has come, then this one waits for up to an hour, and after that it has failed in the same way
- Given somebody changes a draft of the set before Friday, or adds one or takes one out, when they save, then they hear that it had a time. The time is taken away, and Eva finds that in
  her list
- Given the app stood still on Friday, when it is back within an hour, then the set goes out. Later than that, it has failed in the same way
- Given Olga may publish the set, when she changes or removes its time, then she can, and the history says who did it. If the time comes at the
  same moment, then either it went out or it did not, and she hears which

### S-062.4: Get drafts only on request

As an app developer, I can let a program work with drafts, so that a public website never shows one by mistake.

Acceptance criteria:

- Given Web says nothing about drafts, when it reads pages, then it gets only what is public, also when its role may read drafts
- Given it asks for drafts, or for the pages as a certain set will make them, when it may read them, then it gets them, and each says whether it is a draft, and in
  which language. If it may read no drafts, it fails with `access.denied`
- Given a change of a page that does not say where it belongs, when it is sent, then it becomes a draft, and the answer says so. A deletion is such a change: the page stays public until the
  deletion is published. A page that was never public is deleted at once. So a program from before that changes a price every night writes into the draft that a colleague has open, and nothing of it becomes public until somebody
  publishes. The check of S-043.5 says this
- Given an app in which `page` had no drafts, when a release turns them on, then the check of S-043.5 names it as a change that can break a program
- Given a draft is saved, when Sync reads the feed (S-060), then it gets an event only if it may read that draft, and the event says that it is a draft. If not,
  nothing tells that one is missing
- Given a set is published, when Sync, which may read no drafts, asks, then each page gives the event that fits what it could see before: created, updated, or
  gone. None can be read before the page is public
- Given a picture that is public (S-058) stands in a draft, when the page is not public yet, then only those get it who may read the draft, by an
  address for 5 minutes. The lasting address is made when the page is published
- Given the page is taken offline, or gets another picture, when that is public, then the app no longer answers the old lasting address

### S-062.5: Bring other rules

As a plugin author, I can write a plugin with other rules, so that a company gets its own way without changing the framework.

Acceptance criteria:

- Given `content.drafts`, when a plugin that provides it is checked (S-010), then each criterion of S-062.2 and S-062.3 has at least one promise, and the
  report names each one that the plugin breaks
- Given a plugin that asks for two people instead of one, when it is checked, then it passes: the promises say that nothing gets out without another person, and
  not how many there have to be
- Given our plugin, when it is built, then it uses only what every plugin may use
- Given a release disables the plugin, when it runs, then drafts and sets are still there, and S-026 works without a second person or a time.
  The check of the app says before the release that nobody has to look any more.
  A set that had a time has failed as in S-035.3, and does not go out
- Given a workspace turned the plugin off, which S-062.2 limits, when it is off, then the same holds in that workspace alone. When it is on again, the workspace asks for a second person as before, and
  a yes from before no longer counts

## Limits

- **The list** of a member holds what waits for their yes, and what failed or lost its time. Mails about it come with the plugin for messages.
- **A time** is at most one year away. A set has one time. If the workspace is suspended when it comes, the same holds as for an app that stood still.
- **If several errors apply,** the order of S-026 holds. `publish.needs_other_person` comes right after `access.denied`.
- **For an agent,** everything after which something becomes public or stops being public is `risky` (S-022), so a person has to say yes: publishing, taking offline,
  taking back a set, and setting or moving a time. Adding a draft to a set with a time takes the time away, as any change does. Writing a draft and removing a time are `low`.
- **A role for one language** also decides which public texts its holder may read, only if it says so (S-044).
- **An hour** of waiting and **a minute** after the time are starting values.

## Both databases

No difference.

## Not included

- The screens, which come with First apps, and comparing two versions on them.
- More than one person who has to agree, or a fixed order of them.
- **A set that builds on one which is not public yet,** such as the end of the sale. Eva makes it when the first one is out.
- Taking over the drafts plugin's data with another package, and texts made of blocks.
- Showing a draft to somebody without an account.

## Open questions

None.

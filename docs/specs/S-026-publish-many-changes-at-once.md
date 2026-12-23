# S-026: Publish many changes at once

Status: accepted

**Drafts of one record can be built now, change sets cannot.** [RFC 44](../rfcs/0044-drafts-and-languages.md) has the design of S-026.1 without sets, and of the
first two criteria of S-026.4 for a draft that is published by itself.

**Whatever speaks of a set waits for tests, and nobody builds it before:** S-026.2, S-026.3 and the rest of S-026.4. Viewing a shop with a
set reads lists in another way, which is still to be measured, because the first one was too slow (DAT-22, Q-DAT-3). One switch for many
records while others edit, also after a crash, is still to be tried (DAT-23, Q-DAT-4).

## Purpose

Eva prepares a sale: forty pages in three languages, which must appear together. No reader may see one of them early, or half of
them later.

A **draft** is a version of a record that is not public yet. A **change set** is a list of drafts, and of records to take offline or
delete, that become public together. A **reader** is anyone without the right to read drafts. The example is the collection `page` of
a shop. Eva and Olga may edit and publish pages. Tom may only write drafts.

Follows DAT-12, DAT-22, DAT-23, DAT-25, S-022 and S-025.

## Stories

### S-026.1: Work on it unseen

As a member, I can change a page without anyone seeing it, so that nothing half-written is public.

Acceptance criteria:

- Given a public page, when Eva saves a draft of it, then readers get the public version as before, also in lists, search and exports
- Given a page that exists only as a draft, when a reader asks for it, then the answer equals the one for an ID that nobody has
- Given a reader asks for drafts, when the request arrives, then it fails with `access.denied`. The events and the history of a draft
  are for those who may read it
- Given Eva's draft has the address `/sale`, when Olga saves another page with it, public or as a draft, then it fails with
  `data.conflict`, which names the field and nothing of Eva's page
- Given the public page `/sale` of last year, when Eva adds to her set that it goes offline, and saves a new page with this address, then
  the new page fails with `data.conflict` too, whatever is in the set. She changes the old page in a draft instead: then the new sale
  replaces the old one in one step, under the same address
- Given a collection for which the app developer did not turn on drafts, such as `ticket`, when it is read or written, then the
  database gets the same statements as in an app where no collection has drafts

### S-026.2: See the whole before it is public

As a member, I can look at the sale as it will be and hear what would stop it, so that Friday brings no surprise.

Acceptance criteria:

- Given a change set with forty pages, when Eva views the shop with it, then lists, filters and counts give what readers will get, and
  nothing changes for readers
- Given a page with an invalid value, one that points to a page which readers will not get, and one that Eva may not publish, when she
  checks the set, then one answer names all three with their reasons, and none tells her
  whether a page that she may not see exists
- Given a set that holds a page which Eva may not read, when she views, checks, publishes or takes it back, then she hears that something she may not
  see stands in the way, and nothing more

### S-026.3: Publish all or nothing

As a member, I can publish the whole set in one step, so that no reader ever sees a mix.

Acceptance criteria:

- Given a set with 5,000 pages, when Eva publishes it while others read, then each answer has all old or all new versions, never both
- Given the check finds a fault, when she publishes, then it fails with `publish.not_ready`, and no page changes. The check always runs
  again at this moment
- Given anyone changed a draft in the set, or added, removed or changed an entry, after Eva last checked it, when she publishes, then it fails in the same way and
  names these pages: she publishes only what she has seen
- Given the process stops at any moment, when it starts again, then readers have all of the set or nothing of it. If they have it, the
  rest is completed without Eva
- Given Tom, or a plugin, agent or job, when they publish a set or take one back without any right to publish pages, then it fails with
  `access.denied`. If they lack the right for some pages only, it fails with `publish.not_ready`, as the check says. A draft that is published
  by itself, without a set, fails with `access.denied` (S-062.1). The right at this moment counts, also for whoever published the set before
- Given Tom may write drafts of a page, when he adds it to a set, then it succeeds. To add that a page goes offline or is deleted, he
  needs the right to do that, or it fails with `access.denied`
- Given another set of the workspace is still being published, when Eva publishes hers, then it fails with `publish.busy`. The same
  holds for changing or publishing a set that is being published. Sets of other workspaces do not matter
- Given a set that was published, when somebody publishes it again, then it fails with `publish.already_done`, and nothing changes
- Given a published set, when Eva reads the history of a page, then it names the set, and who published it

### S-026.4: Lose no correction, and take it back

As a member, I am told when somebody else changed a page meanwhile, so that no correction is lost.

Acceptance criteria:

- Given Olga corrected the public page after Eva began her draft, when she checks or publishes, then the page is named with both
  versions, and nothing is published. She takes the correction over, or says that hers
  replaces exactly this version
- Given Olga deleted the page after Eva began her draft, when Eva publishes the draft by itself, then it fails with `data.not_found`, as for a
  page that does not exist, and nothing is public. If the page is restored in time (S-049), the draft is back with it. In a set, the check names the
  page as deleted if Eva may read it in the trash, and nothing is published until she takes it out or it is restored
- Given Olga saves a page while the set with it is being published, when both are done, then her change stands on the new version, or she
  got `data.version_conflict`. It is never lost in silence
- Given a published set, when Eva takes it back, then all its pages have their earlier versions again, in one step. A page that it had made
  public for the first time is not public any more, and one that it took offline or deleted is public again
- Given a set of forty pages with a wrong price was taken back, when Eva wants to correct it, then she has a new set with the same entries,
  and what had been public is a draft in it. She corrects the price, checks the set and publishes it
- Given Olga began a new draft of one of these pages meanwhile, when Eva takes the set back, then Olga's draft stays as it is, and is the
  one in the new set. What had been public stands in the history
- Given a set that was taken back, when somebody publishes it or takes it back again, then it fails with `publish.already_done`. Taking
  back a set that was never published fails with `publish.not_published`
- Given an earlier version of one of its pages is not kept any more (S-049), or a value of it was removed for good, when Eva takes the set back,
  then it fails with `publish.too_late`, which names the pages that she may read, and nothing is taken back
- Given Olga changed one of them since, or another page has its earlier address now, when Eva takes the set back, then this page is named as above, and nothing is
  taken back until she decides

## Limits

- **A change set** has at most 5,000 entries. One more gives `input.invalid`. The 500 records of one action (S-049) do not count for publishing a set or
  taking it back. What a deletion takes along (S-049) counts as an entry.
- **If several errors apply,** the first of these is given: `access.denied`, `publish.already_done`, `publish.not_published`,
  `publish.busy`, `publish.too_late`, `publish.not_ready`. So Tom, who may publish nothing, never hears how a set stands.
- **If publishing cannot go on,** readers have the whole set, other sets of the workspace wait, and after 10 minutes the people who run
  the app are told.
- **An address** is taken for everybody as long as any version of a page holds it, public, draft or offline. It is free once that page has
  another one in all of these, or is deleted. Whoever may not read it hears only that it is taken.
- **Languages.** A text in one language can be in a set without the others. What readers get for a missing one is in S-044.

## Both databases

The answers are the same.

## Not included

- The screens for drafts, and who has to approve them.
- Publishing at a set time, and translating.
- Passing an address from one page to another, or exchanging two, in one step.

## Open questions

None.

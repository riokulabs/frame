# S-068: Point to any record, merge two, and know them by other IDs

Status: accepted

Decisions used: DAT-06, AUT-02 (Agreed); DAT-17, DAT-18 (Recommended)

## Purpose

Mia wrote from two addresses, so Acme has her twice. The shop of Acme knows her by the number `1001`. Ana puts the two customers together, and nothing is lost: not her tickets, not the
comments, and not the number.

- A **link to any record** is a relation whose target can be one of several collections, such as `about` of a comment.
- A record can **belong** to such a record, as a comment to its ticket: it is there exactly as long as the ticket is (S-068.7). Other links are not that strong.
- **Merging** puts one record into another of the same collection. The one that is left is the **survivor**. The other is **merged**: its ID leads to the survivor.
- An **outside ID** is what another system calls a record: a source, such as `shop`, and a value, such as `1001`.

What S-025, S-049 and S-050 say about records and relations holds here too.

## Stories

### S-068.1: Point to more than one kind of record

As an app developer, I can say that a comment belongs to a ticket or a customer, so that I need not make each thing twice.

Acceptance criteria:

- Given `about` is a relation with the targets `ticket` and `customer`, when a comment points to a task, then it fails with `input.invalid`. When it points to a ticket that is hidden from
  Ana, deleted, or was never there, then it fails with `data.not_found`, the same for all three
- Given such a relation has `many`, or names a collection that does not exist, one target twice or none, when the files are read or merged, then it fails with
  `schema.invalid_value` or `schema.unknown_collection`, which name the place
- Given a plugin for comments leaves the targets to the app, when the app names `ticket` and agrees that comments belong to it, then comments can be about tickets, and `ticket` stays as it was. If the app names none, it does not start: `plugin.names_missing`. If it
  names one and does not agree, then with `access.needs_yes` (S-073.4)
- Given a comment has a link to a hidden record and does not belong to it, when Ana reads the comment, then the link is marked as unavailable (S-025.2), and does not say which kind of record it is. If she may read the record, she gets its collection, ID and title
- Given Ana asks for all comments about one ticket, about any of 100 tickets, or about tickets at all, when it runs, then she gets the right ones, and hidden records count as in S-050.1. When she asks for those about tickets that are open, then it fails with `input.invalid`
- Given somebody deletes a ticket, when records point to it and do not belong to it, then what `onDelete` says happens, as for every relation, also when one is added at that moment
- Given a release adds the target `task`, when it is ready, then comments can be about every task, also an old one. A relation to one collection can become one to several, if the old target is among them
- Given it takes `customer` away, when comments belong to customers, then nobody sees these comments any more, nothing is lost, and no yes is needed. If `customer` is a target again, they are back. For links by which nothing belongs to a customer, the plan says that they would be lost, and finishing
  needs a yes (S-023.3)

### S-068.2: Put two records together

As a member, I can merge two customers, so that everything about Mia is in one place.

Acceptance criteria:

- Given the schema says that customers can be merged, when Ana merges B into A, then A has its own values, but for the fields where she chose those of B. Tickets, comments and every other
  link that led to B lead to A. In relations to many, A has the links of both, each once. If she chose the files of B for
  a field, they now belong to A, with new addresses. All other files of B go as removed ones do (S-058.5)
- Given B is merged, when anybody reads, changes or links to it by its old ID, then this happens to A, with the rights that they have for A, and the answer has the ID of A.
  Whoever may not read A gets the answer for an ID that nobody has
- Given B was at version 7 and A at 6, when they are merged, then A has a version higher than any that A or B had. So a save with an old copy of either fails with
  `data.version_conflict`
- Given a list, a count or a condition, when it names B, then it gives the same as with A. B itself is in no list
- Given Ana sends the versions of both, when one has changed since, then it fails with `data.version_conflict`. Without both versions, it fails with `data.version_required`
- Given A and B are the same, or one is in the trash, when she merges them, then it fails with `input.invalid` or `data.not_found`. If B is merged already, its ID counts as the
  survivor's
- Given another collection allows only one record for each customer, and both have one, when she merges them, then it fails with `data.conflict`, and nothing is
  changed. The error names that collection only to those who may read it
- Given a ticket of B is locked, or a message is append-only, when B is merged, then it is found at A all the same, and counts as unchanged
- Given C is merged into B, and B then into A, when somebody asks for C, then they get A
- Given Tom reads the history of A, when B was merged into it, then an entry says who did it, when, and which values A got. The older history of B is there too, marked as that
  of B, but only if he could read B by its last values, as for a deleted record (S-049.4). Otherwise nothing says that it is there
- Given a dry run, when Ana asks for it, then she sees which values would be lost, and for each collection how many records that she may read would move

### S-068.3: Merge only what I may

As an owner, I can say who may merge, so that nobody gets to records that were closed to them.

Acceptance criteria:

- Given merging is an action and a right of its own, `customer.merge`, when Ben may only change customers, then it fails with `access.denied`. Beside this right, one needs to read and change every
  field of both records, and to delete B. Otherwise it fails with `access.denied`, which names no field and no value
- Given a condition of some grant or restriction looks at the customer of a ticket, when somebody merges customers, then they need the right to read every ticket and to change its
  customer, as when a target is deleted (S-025.3). Otherwise the tickets of B could open to others
- Given an agent, when it merges, then that is `risky`
- Given Sync reads the feed (S-060), when B is merged, then it hears that B is gone, and, if it may read A, that it is A now. Each record whose link moved counts as changed only for those who
  may read that link

### S-068.4: Finish a large merge

As a member, I can merge a customer with 40,000 tickets, so that size is no reason for a mess.

Acceptance criteria:

- Given more than 500 links would move, when Ana starts, then the answer has an ID with which she can ask how far it is. Until it is done, both customers can be read as before, with their
  own tickets, and changing them or linking to them fails with `data.merging`
- Given a server is killed in the middle, when another takes over, then the merge goes on, and ends with the same result as without a fault
- Given Ana stops it before the end, or it fails for good, when that is over, then both are there as before, with all their links, and can be changed again
- Given her right ends while it runs, when the last step comes, then it fails in the same way

### S-068.5: Know a record by the ID of another system

As an app developer, I can save what the shop calls Mia, so that the next list does not make her again.

Acceptance criteria:

- Given `customer` can have IDs from `shop`, when the shop's program sends `1001` with values, then the customer who has it is changed, or a new one is made if nobody has it. This is
  an action, `customer.saveByOutsideId`, and needs the rights to create and to change customers. Two such calls at the
  same moment make one customer
- Given the call would replace a value, when it has no version, then it fails with `data.version_required`, as every change does (S-049.1). A program that has none, such as one with a nightly list, can say
  that it overwrites. Then it replaces what it sends and nothing else, and the history has the old values
- Given the customer with `1001` is hidden from the program, or it may not change them, when it sends `1001`, then nothing is changed or made. It fails with `data.conflict` for a hidden one, and as
  every change does for one that it may read
- Given a source that the schema does not name, or a value that is empty or longer than 255 characters, when it is sent, then it fails with `input.invalid`. `A1` and `a1` are two values, on both
  databases
- Given another customer has `1001`, when somebody gives it to A as well, then it fails with `data.conflict`, which names the source, and that customer only to those who may
  read it
- Given the customer with `1001` was deleted, when the shop sends `1001` again, then it fails with `data.outside_id_retired`, and nobody is made. That holds also when the trash is empty.
  Somebody with the right to delete customers can free the value
- Given B is merged into A, when the shop sends the value of B, then A is changed. A record can have several values of one source
- Given Ana may not read the outside IDs of customers, when she reads one, or looks for `1001`, then the same happens as for any field that she may not read
- Given Acme and Birch both use the shop, when each has a customer `1001`, then neither knows of the other

### S-068.6: Remove for good what was merged

As an app developer, I can have old values removed from merged records too, so that nothing is forgotten in a corner.

Acceptance criteria:

- Given B was merged into A, when `name` of A is removed for good (S-049.5), then no old name of B is left either, also if C had been merged into B
- Given a large merge runs, when a name of A or B is removed for good, then that is done at once: `data.merging` does not hold it up, and the merge brings no old name back
- Given an outside ID is personal, when it is removed for good, then nobody can read it any more. If the shop sends it again, a new customer can be made, and the one who asks for the
  removal is told this before

### S-068.7: Keep with a record what belongs to it

As an app developer, I can say that comments belong to a ticket, so that nobody has to tidy up after it, and nobody sees a comment on something hidden.

Acceptance criteria:

- Given 100,000 comments belong to a ticket, when Ana deletes the ticket, then it works, and she needs no right to the comments. From then on, no comment is in a list, a count or a search, and reading, changing, deleting or restoring one fails with `data.not_found`. Nothing was written to a comment, and its
  history has no entry of this
- Given the ticket is restored, when that is done, then every comment is there as it was. One that somebody had deleted by itself before stays deleted
- Given a comment is written while somebody deletes the ticket, when both are done, then no comment is there without its ticket: either it went along, or writing it failed with `data.not_found`
- Given Ana may read comments and not this ticket, when she reads, lists, counts, changes or deletes comments, or follows them live, then those of this ticket are not there for her, although no role says so. That holds for her token and her agent too
- Given a restriction hides the ticket from the plugin for comments, when code runs with the role of this plugin, then it sees the comments all the same, so that it can look after them. What it may show to somebody, it has to ask (S-042.5). Every other plugin and role sees only comments of
  records that it may read
- Given a comment, when somebody wants to move it to another ticket, then it fails with `input.invalid`
- Given only one draft may belong to a page, when the page is in the trash, then its place stays taken, and a value that has to be unique does too: `data.conflict`
- Given the ticket leaves the trash for good, when that is done, then its comments went before it, with their values. That holds while the plugin is off, for a collection that the app does not name any more, and for a comment that was deleted earlier. If the server is killed in between, the ticket is still in the
  trash, and the next night goes on. A server of a release that does not know all collections removes nothing, and after 3 days the report says that old trash is kept
- Given a migration removes `ticket` with its records, when I plan it, then the plan names each collection of a plugin that loses records by this, before I say yes
- Given a plugin wants to hear of comments, or asks what became of them (S-049.6), when it may not read all tickets, then it is refused. When it may, a comment that went with its ticket is "in the trash" for as long as the ticket is, and then "gone"
- Given comments would belong to two records at once, or to something that belongs to another record itself, or any other collection points to comments, when the files are merged, then it fails with `schema.invalid_value` or `schema.invalid_target`, which name the place

### S-068.8: Link to something that may go

As an app developer, I can link a comment to the one that it answers, so that a deletion is never held up by those who point to it.

Acceptance criteria:

- Given 10,000 comments answer one, when that one is deleted, then it works at once, and each answer shows its link as unavailable, the same as for a hidden comment. When it is restored, the links are there again
- Given it leaves the trash for good, when that is done, then these links are empty, and no answer has a new version or an entry in its history
- Given an answer and the comment that it answers belong to two tickets, when it is saved, then it fails with `input.invalid`, or with `data.not_found` if Ana may not see that comment
- Given a role or a restriction has a condition on such a link, when the app is checked, then it fails with `access.invalid_rule`: an emptied link could open something to others although nobody changed it. The one exception: drafts of which I am the reviewer. If the link is empty, nobody gets a draft by it
- Given the reviewer of a draft is suspended, when somebody reads the draft, then the reviewer still stands there

## Limits

- **A name is taken once:** if the app has an action `ticket.merge` or `ticket.saveByOutsideId` of its own, then the schema cannot also turn on merging, or a
  source of outside IDs, for tickets (`action.duplicate_name`, S-022.2).
- **Off by default:** a collection says that it can be merged, and which sources it has. A plugin cannot say so for a collection of the app. Append-only and `global` collections and those of the core
  cannot be merged. Neither can one with drafts, before a spec for it.
- **State and number:** A keeps its own. B's locks do not stop a merge; A's do (`data.locked`).
- **A merge is not taken back** by itself. The values of B can be read in the history for 90 days, and its ID leads to A for as long as A is kept. If A is
  deleted, so is what B's ID led to; if it is restored, both work again.
- **Links between A and B** go away: no record becomes its own neighbour by a merge.
- **A condition does not look into the record behind such a link,** so nobody finds "comments about open tickets" in one question. Nobody sorts or groups by such a link either.
- **First come links by which a record belongs to another.** The other ones with several kinds of target follow later: until then, they fail with `schema.invalid_value`.
- **What nobody hears of:** that comments went out of sight with their ticket, or came back. Whoever listens hears of the ticket.
- **At most** 20 targets, 20 sources for each collection, 100 outside IDs for each record, and 100,000 links for one merge (`data.too_many_links`). These are starting values. A merge that would
  bring A above 1,000 links in one relation to many fails in the same way.
- **An outside ID is `personal`** unless the schema says otherwise. It is not a secret.
- **If several errors apply,** the order of S-049 holds. `data.merging` stands beside `data.locked`, and `data.outside_id_retired` comes with `data.conflict`.

## Both databases

No difference.

## Not included

- Finding records that may be the same, and merging many pairs in one go.
- Links to several records of several kinds. A collection of its own does that.
- Reading a list from a file (DAT-37), and exchanging changes in both directions (CON-14).
- Merging members or users.
- What removing a whole person means for outside IDs. That comes with TRU-08.

## Open questions

None.

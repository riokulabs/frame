# Spike: is publishing by flip and fold correct while people work?

Decision: DAT-23 Result: not run yet Date: 2026-12-22

## Question and pass mark

> Is flip and fold correct under concurrent edits, crashes and Galera?

> Publish 5,000 entries while 20 clients edit and 50 read, on PostgreSQL 16, MariaDB 11.8 and three-node Galera with one writer. Kill the worker 20 times. Pass: no reader sees a mix, no edit is lost, final rows equal the expected set, and other writes stay under 200 ms at p95.

How the mark is read, fixed before the first run:

- **The sets:** 6,000 documents, and ten sets published one after the other while edits and reads go on. Each has 5,000 entries: about 4,200 publish a changed or new document, the others unpublish or delete one. 1,000 documents are not in a set, others each time. So there are ten flips, not one.
- **An edit** adds 1 to a counter of one random document. Every second edit also replaces the title, which the sets change too. 20 clients, a tenth of a second apart. An edit is confirmed when its commit is answered.
- **The state of a document** is known by the number of the set that wrote it last. Only the sets write that number, and an edit leaves it as it is, so an edit never looks like a mix. A document that is not there counts as a state too.
- **A mix:** one read of 100 neighboring documents, or of all, that fits neither the state before the set nor the state after it, document by document. 50 readers, each reads again at once. On Galera they use all three nodes; a node that is behind may show the older state, but only as a whole.
- **A lost edit:** the counter of a document that exists at the end is lower than its confirmed edits. It may be higher by edits that ended without an answer. Those are counted, and a counter that is higher by more than that is a miss of the expected set.
- **The right title:** an edit that began after a flip was confirmed wins over that set. A set wins over an edit that was confirmed before its flip began, because the check takes the edit over and the user accepts that the title is replaced. If the two overlap in time, both are right. A title that a later confirmed change should have replaced is a miss.
- **An edit on a document that the set then removes** counts as neither lost nor kept.
- **Expected set at the end,** compared document by document on every node: exactly the documents that the last states name, each with the content of its last set, the right title and the right counter; no layer row left; one commit record for each entry of each set, not two.
- **The kills:** 20, two in each set. The worker checks, flips and folds. It gets a hard stop at five exact points, four times each: after the check, in the flip before its commit, after the flip before the first batch, in the middle of a batch, and at the end of a batch before its commit. A new one goes on at once. Batches of 200, a tenth of a second apart.
- **Other writes:** p95 of the edits that began and ended while a worker was at work, with their repeats. Edits while the killed worker was away do not count, because nothing holds them up then. p95 of all edits is reported beside it.
- **The design as it is written** counts. It says nothing about an edit between the check and the flip. If edits are lost there, that is a miss; a second run with a lock over both steps then shows whether that is the cause, and does not change the result.
- **The test itself:** a reader that asks for the live set in a separate statement, up to 0.3 seconds before the data, must show a mix. An edit that does not fold its document first must be lost, and must leave a wrong title. A worker that folds a batch twice must show double commit records.

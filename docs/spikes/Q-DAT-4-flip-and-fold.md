# Spike: is publishing by flip and fold correct while people work?

Decision: DAT-23     Result: not run yet     Date: 2026-12-22

## Question and pass mark

> Is flip and fold correct under concurrent edits, crashes and Galera?

> Publish 5,000 entries while 20 clients edit and 50 read, on PostgreSQL 16, MariaDB 11.8 and three-node Galera with one writer. Kill the worker 20 times. Pass: no reader sees a mix, no edit is lost, final rows equal the expected set, and other writes stay under 200 ms at p95.

How the mark is read, fixed before the first run:

- **The set:** 6,000 documents. 5,000 entries: 3,500 change a published document, 500 publish a new one, 500 unpublish, 500 delete. 1,000 documents are not in the set.
- **An edit** adds 1 to a counter of one random document, a tenth of a second apart for each client. It is confirmed when the commit is answered.
- **A mix:** one read of 100 neighboring documents, or of all, that shows some entries of the set as published and others as not. Each reader reads again at once. On Galera the readers use all three nodes.
- **A lost edit:** the counter of a document that still exists at the end is not its start value plus the confirmed edits.
- **The kill:** the process that folds gets a hard stop 20 times while it folds, and a new one goes on. Batches of 200, a tenth of a second apart.
- **Other writes:** all edits from the start of the check until the set is done, with their repeats.
- **The design as it is written** counts. It says nothing about an edit between the check and the flip. If edits are lost there, that is a miss; a second run with a lock over both steps then shows whether that is the cause, and does not change the result.
- **The test itself:** a reader that asks for the live set in a separate statement must show a mix, and an edit that does not fold its document first must be lost.

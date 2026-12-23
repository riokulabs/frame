# Spike: is removed access gone at once on every Galera node?

Decision: AUT-10, DAT-15     Result: not run yet     Date: 2026-12-22

## Question and pass mark

> Do reads by key stay reliable on Galera when access has just changed on another node?

> On three nodes with write load, remove a role on node A and at once request on node B, 100,000 times. Pass: zero old-access results, and at most 5 ms added at the 95th percentile.

How the mark is read, fixed before the first run:

- **Three nodes** of MariaDB 11.8 with Galera on one computer, so the network between them is faster than a real one. The report says so.
- **Remove a role:** one transaction on node A deletes the role of a member and raises the access version of that member. **At once:** the request on node B starts as soon as the commit is answered, on a connection that was open before.
- **The request** reads the policy version of the workspace and the access version of the member by key, with a causal read (`wsrep_sync_wait`), as AUT-10 says. **Old access:** the version is lower than the one that was committed, or the removed role is still found. One of 100,000 is a miss.
- **Write load:** 300 other changes a second on node A, each of 1 to 20 rows, and one of 5,000 rows every second.
- **Added time:** the 95th percentile of the causal read, minus that of the same read without waiting, on node B, in turn, during the same load. At most 5 ms.
- **The test itself:** the same 10,000 times without the causal read must find old access at least once. If it does not, the experiment proves nothing, and the load must be raised before the real run.

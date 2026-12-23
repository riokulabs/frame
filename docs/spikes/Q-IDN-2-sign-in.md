# Spike: does sign-in with Better Auth hold on the supported versions?

Decision: IDN-03, DAT-15 Result: not run yet Date: 2026-12-22

## Question and pass mark

> Does this also hold on Node.js 26, MariaDB 11.8 and 12.3, Galera, and with passkeys and SAML?

> Run the spike suite on Node.js 26, MariaDB 11.8, MariaDB 12.3 and three-node Galera, adding passkey, SAML and OIDC sign-in from two providers. Pass: zero cross-realm accepts in 10,000 mixed requests, zero duplicate users in 1,000 concurrent sign-ups, and all conflicts retried.

"This" is the result of the earlier test, in `docs/branches/04-identity/better-auth-spike.md`: several instances of Better Auth serve separate realms in one process, through our own database adapter and guard.

How the mark is read, fixed before the first run:

### What runs

- **Four setups:** MariaDB 11.8, MariaDB 12.3, Galera with three nodes on MariaDB 11.8, and PostgreSQL 16. The mark does not name PostgreSQL; it runs because the earlier test had it on Node.js 22 only. Each part below runs on each setup, and one miss on one setup is a miss.
- **Writers on Galera:** with one writer, as DAT-15 supports it, the result counts. All parts run a second time with writes on all three nodes, which is experimental. That is reported and does not change the result.
- **Versions:** Node.js 26. Better Auth and its packages for passkeys and single sign-on in one version, the newest that is at least 7 days old on the day of the run. The earlier test had 1.7.31. The report names every exact version.
- **Realms:** the five of the earlier test, in one process: `staff`, two workspace realms in databases of their own, and two that share one database. Each has its own secret, cookie prefix and path.
- **On Galera** the process has a pool for each node. With one writer, every transaction that writes goes to that node and the reads of a session go to the three in turn. With three writers, each request goes to the next node. Reads of a session wait for the writes of the other nodes (`wsrep_sync_wait=1`).
- **Isolation:** `READ COMMITTED` everywhere, as in DAT-19. The servers do not repeat anything themselves (`wsrep_retry_autocommit=0`), otherwise conflicts happen that nobody hears of.
- **One host name and one passkey domain** for all five realms, which differ in path and cookie prefix only. With different ones the browser would refuse, and not our guard.
- **The library's own limit on requests is off.** With it, 50 at a time from one address are refused, also the right ones. So this test says nothing about that limit.
- **The earlier suite is not kept.** It is built again from its table of eight questions. All eight are asked again and must give the same answer.
- **Two providers,** both on this computer: Keycloak and authentik. They are written by different people in different languages, and each offers SAML and OIDC. That makes four connections. No outside account is used.

### The parts of the mark

- **Cross-realm accept:** a request with the proof of one realm that another realm answers as signed in, or that is answered with the user of another realm.
- **10,000 mixed requests** on each setup, 50 at a time, in random order with a fixed seed. The users of the realms have the same email addresses.
  - **5,000 carry a right proof** and must be accepted, with the right user: without them, a server that refuses everybody would pass. They come in equal parts from passwords, passkeys, SAML and OIDC.
  - **5,000 carry a wrong one.** 4,300 are for another realm, in six kinds of about equal size: a cookie as it is, the same renamed, a cookie signed with the secret of the other realm, a bearer token, a passkey answer, and a SAML or OIDC answer. Half of each kind goes between the two realms that share a database, in both directions, the other half between all others.
  - **700 use a sign-in that was ended.** It is the same realm and the right user, so an accept is no cross-realm accept. It still fails the test, because the earlier test checked it as well, and it is counted on its own.
  - **Each wrong proof is shown to be good.** It goes to the wrong realm first and must be refused there, then to its own and must be accepted. An ended sign-in was accepted before it was ended. A proof that its own realm refuses does not count and is replaced. More than 1 in 100 of those: the run is not valid.
- **1,000 concurrent sign-ups** on each setup: 50 new addresses, 20 sign-ups for each, all started at once, in one realm. 5 of the 20 write the address with capitals, such as `Ann@` for `ann@`: that is the same address. With three writers, the 20 are spread over the three nodes, because that is where they meet. Afterwards each address has exactly one user, one account with a password, and no row that belongs to no user. The password that works is one of the 20 that were sent. The 19 others get an answer that the design allows: that the address is taken, or the same answer as the first, which gives nothing away (S-033). An error 500, or no answer, is a miss. The same 1,000 are then sent to the two realms that share a database: one user for each address **and realm**.
- **First sign-in through a company** makes users too, so it is part of "duplicate users": 50 new people, each coming in 20 times at once with answers of their own, half by SAML and half by OIDC. One user for each.
- **What a conflict is:** the errors 1213, 1020 and 1205 on MariaDB and Galera, and 40P01 and 40001 on PostgreSQL, also at commit. They are counted in the driver, below our adapter, so the adapter cannot hide one. After each of them the whole transaction is taken back before it is repeated, also after 1205, where MariaDB takes back only the statement.
- **All conflicts retried:** each one must end in a repeat that succeeds, or, after 3 repeats, in an error that says "try again". Missed when one ends as another error, or as a success without the row.
- **Enough conflicts:** at least 100 that hit our adapter, on each setup. Sign-ups alone may give few, so a second program changes the same rows in the opposite order at the same time. A setup that stays below 100 is "not shown", and the result is then "partly tested" at best.
- **The counters of the servers** for deadlocks, and on Galera for refused and aborted transactions, are reported beside ours. They do not decide: one transaction can count in two of them, and PostgreSQL has none for serialization failures.

### Added, because three specs wait for this test

These are not in the mark. They are reported as findings and do not change the result, except where they are a cross-realm accept or a duplicate user.

- **One answer sent twice** (S-045): 200 SAML answers, each sent twice at the same moment, with three writers to two nodes. How many are accepted twice? The same for a code of OIDC and for a link for a new password (S-033).
- **Closed at once** (S-034): 1,000 sign-ins are closed on one node, and the next request goes to another. How many are still accepted?
- **An address that somebody else registered and never confirmed** (S-033, S-045): what happens to it when the real person comes in through a company?
- **A provider that is removed** (S-045): do its sign-ins still work?

### The test itself

Each of these is broken on purpose once, on one setup, and the test must notice it:

- two realms share the secret and the store: at least one cross-realm accept
- the rule that an address is unique within a realm is taken out: at least one duplicate user
- a realm does not check for whom a SAML answer was made: at least one cross-realm accept with SAML
- the adapter does not repeat: at least one conflict that is not retried
- a server refuses everybody: the right proofs must fail the test

### An extra run of the company sign-ins, planned after the first results

Written on 2026-12-23, after PostgreSQL and before the extra run. On PostgreSQL, 4 of the 50 new people got no user, because all 20 of their sign-ins were refused. Nobody got two. By the wording above, "one user for each", that is a miss, and it stays one. The two providers had 1.8 CPUs together.

The extra run repeats only this part, with more CPU for the providers and nothing else changed. It stands beside the first result and does not replace it.

- **If only the load was the reason,** all 50 get exactly one user, no fetch of settings or keys times out, and Keycloak refuses no code.
- **Against it speaks** a person without a user although the providers answered in time, a refusal of a right sign-in with another cause than a timeout, or as many refusals as before in spite of more CPU.
- **A person with two users** is a duplicate, in this run as in any other.

### A second count of the conflicts, added after MariaDB 12.3

Written on 2026-12-23 at 13:07 UTC, after PostgreSQL, MariaDB 11.8 and MariaDB 12.3. The nodes of Galera were starting, and no request had gone to them.

The wording above calls a conflict missed when it ends as another error. It forgot one case. The same link for a new password is sent twice at the same moment, and both requests want the same row. One loses, is repeated, finds the link used and is refused with `INVALID_TOKEN`. That is the right answer, because a link works once. MariaDB 12.3 had 2 of these among 202 conflicts, and all 200 links worked exactly once. MariaDB 11.8 had 1 case among 339, probably the same, but its error was not logged.

- **The old wording and its results stay:** by it, MariaDB 11.8 and 12.3 missed this part.
- **Beside it stands a second count,** on every setup: conflicts whose repeat was refused with `INVALID_TOKEN`, each with its line in the log. A case without such a line, or with another error, is not in it and stays a miss in both counts.

## Limits of this test, known before

- **No real company service.** Microsoft Entra and Okta need outside accounts. Two programs on this computer say how the library deals with SAML and OIDC, not how it deals with their peculiarities. The report says so in its first lines.
- **Passkeys** come from the virtual device of a Chromium browser, driven by a program. No phone and no security key is tried.
- **One computer.** The three nodes have hardly any distance, so there are fewer conflicts between them than in real use. Nothing here is a measurement of speed.
- **Time:** no number of the mark depends on speed, so the run needs no quiet computer. It takes at most 8 CPUs and 16 GB together.
- **A change in our adapter** that is needed to pass is allowed once, before the real run, and is described. Afterwards nothing is changed.

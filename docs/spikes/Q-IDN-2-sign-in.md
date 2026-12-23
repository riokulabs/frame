# Spike: does sign-in with Better Auth hold on the supported versions?

Decision: IDN-03, DAT-15     Result: not run yet     Date: 2026-12-22

## Question and pass mark

> Does this also hold on Node.js 26, MariaDB 11.8 and 12.3, Galera, and with passkeys and SAML?

> Run the spike suite on Node.js 26, MariaDB 11.8, MariaDB 12.3 and three-node Galera, adding passkey, SAML and OIDC sign-in from two providers. Pass: zero cross-realm accepts in 10,000 mixed requests, zero duplicate users in 1,000 concurrent sign-ups, and all conflicts retried.

"This" is the result of the earlier test, in `docs/branches/04-identity/better-auth-spike.md`: several instances of Better Auth serve separate realms in one process, through our own database adapter and guard.

How the mark is read, fixed before the first run:

### What runs

- **Four setups:** MariaDB 11.8, MariaDB 12.3, Galera with three nodes on MariaDB 11.8, and PostgreSQL 16. The mark does not name PostgreSQL; it runs because the earlier test had it on Node.js 22 only. Each part below runs on each setup, and one miss on one setup is a miss.
- **Versions:** Node.js 26. Better Auth and its packages for passkeys and single sign-on in one version, the newest that is at least 7 days old on the day of the run. The earlier test had 1.7.31. The report names every exact version.
- **Realms:** the five of the earlier test, in one process: `staff`, two workspace realms in databases of their own, and two that share one database. Each has its own secret, cookie prefix and path.
- **On Galera** the process has a pool for each node and sends each request to the next one, so a sign-in made on one node is used on another. Reads of a session wait for the writes of the other nodes (`wsrep_sync_wait=1`).
- **The earlier suite is not kept.** It is built again from its table of eight questions. All eight are asked again and must give the same answer.
- **Two providers,** both on this computer: Keycloak and authentik. They are written by different people in different languages, and each offers SAML and OIDC. That makes four connections. No outside account is used.

### The parts of the mark

- **Cross-realm accept:** a request with the proof of one realm that another realm answers as signed in, or that is answered with the user of another realm.
- **10,000 mixed requests** on each setup, 50 at a time, in random order with a fixed seed. 5,000 carry a right proof and must be accepted, with the right user: without them, a server that refuses everybody would pass. 5,000 carry a wrong one, about 700 of each kind: a cookie of another realm as it is, the same renamed, a bearer token of another realm, a cookie signed with the secret of another realm, a sign-in that was ended, a passkey answer made for another realm, and a SAML or OIDC answer made for another realm. The users of the realms have the same email addresses. The right proofs come in equal parts from passwords, passkeys, SAML and OIDC.
- **1,000 concurrent sign-ups** on each setup: 50 new addresses, 20 sign-ups for each, all started at once, in one realm. Afterwards each address has exactly one user, one account with a password, and no row that belongs to no user. The password that works is one of the 20 that were sent. The same 1,000 are then sent to the two realms that share a database: one user for each address **and realm**.
- **First sign-in through a company** makes users too, so it is part of "duplicate users": 50 new people, each coming in 20 times at once with answers of their own, half by SAML and half by OIDC. One user for each.
- **All conflicts retried:** our adapter counts each deadlock and each serialization failure that the server reports, also at commit, and what became of it. Each must end in a repeat that succeeds, or, after 3 repeats, in an error that says "try again". Missed when one ends as another error, as a success without the row, or is not counted. The counters of the servers are compared: more conflicts there than in ours is a miss. At least 100 real conflicts must occur on Galera, otherwise the load is raised before the real run.

### Added, because three specs wait for this test

These are not in the mark. They are reported as findings and do not change the result, except where they are a cross-realm accept or a duplicate user.

- **One answer sent twice** (S-045): 200 SAML answers, each sent to two nodes at the same moment. How many are accepted twice? The same for a code of OIDC and for a link for a new password (S-033).
- **Closed at once** (S-034): 1,000 sign-ins are closed on one node, and the next request goes to another. How many are still accepted?
- **An address that somebody else registered and never confirmed** (S-033, S-045): what happens to it when the real person comes in through a company?
- **A provider that is removed** (S-045): do its sign-ins still work?

### The test itself

Each of these is broken on purpose once, on one setup, and the test must notice it:

- two realms share the secret and the store: at least one cross-realm accept
- the rule that an address is unique within a realm is taken out: at least one duplicate user
- the adapter does not repeat: at least one conflict that is not retried
- a server refuses everybody: the right proofs must fail the test

## Limits of this test, known before

- **No real company service.** Microsoft Entra and Okta need outside accounts. Two programs on this computer say how the library deals with SAML and OIDC, not how it deals with their peculiarities. The report says so in its first lines.
- **Passkeys** come from the virtual device of a Chromium browser, driven by a program. No phone and no security key is tried.
- **One computer.** The three nodes have hardly any distance, so there are fewer conflicts between them than in real use. Nothing here is a measurement of speed.
- **Time:** no number of the mark depends on speed, so the run needs no quiet computer. It takes at most 8 CPUs and 16 GB together.
- **A change in our adapter** that is needed to pass is allowed once, before the real run, and is described. Afterwards nothing is changed.

# Spike: does sign-in with Better Auth hold on the supported versions?

Decision: IDN-03, DAT-15 Result: failed Date: 2026-12-23

**No sign-in was accepted in a wrong realm, and nobody got two users,** in 10,000 mixed requests and 3,000 sign-ups on each of PostgreSQL 16, MariaDB 11.8, MariaDB 12.3 and Galera with one writer.

**It still failed, by our own wording from before the run.** The two reasons follow. No real company service was tried: the providers were Keycloak and authentik on the same computer.

### The 4 of 50 people without a user

On PostgreSQL and on MariaDB 11.8, 4 of 50 new people got no user, because all 20 of their sign-ins through a company were refused. On MariaDB 12.3 and Galera, all 50 got theirs.

- **Why, as far as it is shown:** each refusal came while the app talked to the provider by OIDC. SAML had none. 1,000 sign-ins came at once, and both providers had 1.8 CPUs together. Most refusals are answers that came too late, or an error of the provider itself. None is about a wrong realm, a signature or a conflict in our database.
- **Why, only likely:** that these four were refused for the same reasons as the others, because the test kept the reasons together and not for each person. And that the load was the cause: in the extra run with more CPU everybody got a user, but 74 of 1,000 sign-ins were still refused.
- **What the person sees:** the browser comes back from the company to the page of our app that the sign-in named, with `error` and `error_description` in its address, such as `discovery_failed` and `Discovery request timed out`. That can take 10 seconds. The library shows no page of its own here, so what the person reads is up to us. The test had no such page.
- **Whether a second try works:** in the extra run it did, for five people who had at least one refusal, but also a user already. For somebody without a user it is not tested, because there was none left. In the first runs, the 20 tries of a person were sent at the same moment, so none of them was a second try. An answer that was refused cannot be sent again: the person has to start anew. For it speaks that all 2,500 company sign-ins in the mixed requests of each setup were accepted, 50 requests at a time, with the same providers and the same CPU.

### Which misses are real

| Miss                                                               | Real?                                                                                            |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------ |
| 4 of 50 people without a user, on PostgreSQL and on MariaDB 11.8   | **Yes.** People with a right proof were turned away                                              |
| 2 conflicts on MariaDB 12.3 and 2 on Galera that ended as an error | **No.** A link was sent twice at once, worked once, and the second was refused: the right answer |
| 1 conflict on MariaDB 11.8 that ended as an error                  | **Open.** Probably the same, but its error was not logged. So it counts as a miss                |

Without the four right answers, MariaDB 12.3 and Galera have no miss. PostgreSQL and MariaDB 11.8 still do, so the result stays "failed".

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

**A second try, added at 14:01 UTC on 2026-12-23,** also before the extra run. What counts was written down at 14:03 UTC:

- **Who:** each person who has no user after the numbers of the extra run were taken. If there is none, the first five people with at least one refusal. If there is none of those either, the second try is "not tested".
- **How:** at least 10 seconds after the last answer, one person after another, each once and from the start at the company.
- **Passed:** each of them is signed in at that one try, and has exactly one user afterwards. Whoever had a user before gets the same one. One refusal, or a second user, and it is not passed.
- **It says only** that somebody who comes back when the rush is over gets in. It is no part of the mark. The result of the first runs stays "failed", whatever the extra run and the second try show.

The extra run also keeps what was missing before: the reason of each refusal for each person, and the error of each conflict.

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

## What was run

- **Versions:** Node.js 26.15.1. PostgreSQL 16.16, MariaDB 11.8.10, MariaDB 12.3.4, and Galera with three nodes of MariaDB 11.8.10. Better Auth 1.7.30 with its packages for passkeys and single sign-on in the same version, Kysely 0.29.9, `pg` 8.23.1, `mariadb` 3.5.5. Keycloak 26.8.3 and authentik 2026.11.0.
- **Two servers of the test app** on Node.js, behind one test program. All containers together were held to about 4 CPUs: the two providers 1.8, each app server 0.45, the database 0.5, or 0.2 for each Galera node.
- **`deadlock_timeout` of PostgreSQL was 0.1 s** in place of 1 s, so that enough deadlocks happened in the time.
- **A cheaper password hash** was used, because 3,000 sign-ups with the real one only measure the processor. One part ran again with the real one: see "The real password hash".
- **Each setup ran in two parts,** the mixed requests and the rest, each with new databases.
- **The first run on PostgreSQL does not count.** authentik's database had too little CPU, and 58 of 5,000 right proofs were refused. The CPU was shared out anew, more logging was added, and PostgreSQL ran again from the start. The first run is shown at the end of the results.
- **Changed during the series:** after MariaDB 11.8, the log names a conflict whose repeat ended as another error, and the conflicts are counted once more at the very end. Both hold from the second part of MariaDB 12.3 on. Nothing else was changed.

## Results

| Part of the mark                                              | PostgreSQL 16        | MariaDB 11.8         | MariaDB 12.3   | Galera, one writer |
| ------------------------------------------------------------- | -------------------- | -------------------- | -------------- | ------------------ |
| Cross-realm accepts in 10,000 mixed requests                  | 0, met               | 0, met               | 0, met         | 0, met             |
| Right proofs accepted, with the right user                    | 5,000 of 5,000       | 5,000 of 5,000       | 5,000 of 5,000 | 5,000 of 5,000     |
| Ended sign-ins accepted                                       | 0 of 700             | 0 of 700             | 0 of 700       | 0 of 700           |
| Wrong proofs that their own realm refused as well             | 0                    | 0                    | 0              | 0                  |
| Duplicate users, 1,000 sign-ups in one realm                  | 0, met               | 0, met               | 0, met         | 0, met             |
| Duplicate users, the same in two realms that share a database | 0, met               | 0, met               | 0, met         | 0, met             |
| Duplicate users, first sign-in through a company              | 0                    | 0                    | 0              | 0                  |
| New people who got their one user through a company           | 46 of 50, **missed** | 46 of 50, **missed** | 50 of 50, met  | 50 of 50, met      |
| Conflicts that hit our adapter (at least 100)                 | 168                  | 339                  | 202            | 195                |
| … repeated with success                                       | 84                   | 250                  | 192            | 193                |
| … answered "try again" after 3 repeats                        | 84                   | 88                   | 8              | 0                  |
| … ended as another error                                      | 0, met               | 1, **missed**        | 2, **missed**  | 2, **missed**      |
| … the same, by the second count                               | 0                    | 1, not logged        | 0              | 0                  |

No conflict ended as a success without its row, and none left a row without a success.

### What the misses are

**People without a user.** On PostgreSQL and on MariaDB 11.8, 4 of 50 new people got no user, because all 20 of their sign-ins were refused. Nobody got two. The words of the question, "zero duplicate users", are met. Our wording from before the run says "one user for each", and by that it is missed. The refusals, out of 1,000 sign-ins at once on each setup:

| Why it was refused                                    | PostgreSQL 16 | MariaDB 11.8 | MariaDB 12.3 | Galera, one writer |
| ----------------------------------------------------- | ------------- | ------------ | ------------ | ------------------ |
| The settings of the provider did not come within 10 s | 152           | 156          | 89           | 78                 |
| Its keys did not come within 5 s, or with an error    | 100           | 10           | 84           | 14                 |
| Keycloak: the code or its session is not valid        | 62            | 0            | 0            | 123                |
| authentik: error 500                                  | 4             | 42           | 0            | 20                 |
| "Unauthorized", sender not shown                      | 2             | 0            | 0            | 7                  |
| **Together**                                          | **320**       | **208**      | **173**      | **242**            |

- Each refusal because of keys has its line in the log of the app, and none is about an issuer, a receiver or a signature.
- Why Keycloak refused the codes is not shown. Probably they were too old by then.
- On PostgreSQL and MariaDB 11.8, the errors 500 of authentik come from a limit of our own setup: its database had no connection left. For Galera that is likely as well: its log has the same message.
- An extra run with more CPU for the providers stands below, beside this result. It does not change it.

**Conflicts that ended as another error.** On MariaDB 12.3 and on Galera, all 4 are the case that the second count describes: the same link for a new password was sent twice at once, one request lost, was repeated, and was rightly told that the link is used. On MariaDB 11.8 the one case was not logged. It is probably the same, but that is not shown.

### The extra run of the company sign-ins

Run once, on 2026-12-23 at 16:57 UTC, on PostgreSQL 16.16, with 5.6 CPUs for the two providers in place of 1.8. What it had to show stands above, from before the run.

| Part                                  | First run      | Extra run    |
| ------------------------------------- | -------------- | ------------ |
| New people who got exactly one user   | 46 of 50       | **50 of 50** |
| People with two users                 | 0              | 0            |
| Sign-ins refused, of 1,000 at once    | 320            | **74**       |
| Settings of the provider: too late    | 152            | 16           |
| Settings of the provider: error 500   | 0              | 4            |
| Its keys: too late                    | not told apart | 27           |
| Its keys: error 500                   | not told apart | 12           |
| Its keys, together                    | 100            | 39           |
| authentik: error 500 at another place | 4              | 15           |
| Keycloak: the code or its session     | 62             | 0            |
| "Unauthorized", sender not shown      | 2              | 0            |
| Conflicts in our database             | 0              | 0            |

**Was only the load the reason? Not shown in full.** By the words from before the run, all 50 had to get one user, no fetch was to time out, and Keycloak was to refuse no code. The first and the last are met. The second is not: 43 fetches still came too late.

- **All 74 refusals are of authentik by OIDC.** 11 of the 12 people who came that way had some. Each of the 12 got in with at least 8 of 20 tries. SAML and Keycloak had none.
- **31 of them are errors 500,** and so have another cause than a timeout. The log of authentik has the same reason for each: its database had no connection left. That is a limit of our own setup.
- **None is about a realm, a signature or our database.**

**The second try: passed, for five people.** Nobody was without a user, so it was the first five with a refusal, as written before. At least 10 seconds after the last answer, each was signed in at the one try, in 0.3 to 0.8 seconds, and as the same user as before. It says nothing about a person who got no user at all.

**What limits this run:** other programs used the same computer. While the visits were prepared, and perhaps in the first seconds of the answers, it had as little as 1% of its processors free. After that, at least 42%. So a part of the late fetches may come from the other programs. The providers had already served a small run with 5 people, so they were warm.

### Galera with three writers, experimental

This does not change the result.

- **The mixed requests did not run to the end.** After 23 seconds, signing people up with a passkey failed with "Challenge not found", and the test stopped. So there are no numbers for this part. The challenge was saved through one node and taken through another a moment later. In our adapter only plain reads wait for the other nodes. Transactions that write do not, and taking a challenge is one. That is the likely cause, read in the code and not shown by a run.
- **Sign-ups:** 0 duplicate users in all three parts. Through a company, 50 of 50 people got their one user, with 194 of 1,000 sign-ins refused.
- **Conflicts:** 790, four times as many as with one writer. 226 were repeated with success, and 564 ended as another error, which our wording calls missed. By the log, 479 of them were second sign-ups with an address that was taken by then, and 85 were links that were used by then. Both are right answers. The second count names only the links, so the 479 stay outside of it.
- **Sent twice at once,** to two nodes: both SAML answers accepted 0 times of 200, both OIDC codes 59 times, both links 0 times. **Closed on one node:** 0 of 1,000 accepted by the next request.

### The deliberate faults

All five were noticed, on PostgreSQL:

| Broken on purpose                                      | What the test said                                |
| ------------------------------------------------------ | ------------------------------------------------- |
| Two realms share the secret and the store              | Cross-realm accepts                               |
| An address need not be unique                          | Several users for one address, in all three parts |
| A realm does not check for whom a SAML answer was made | 18 cross-realm accepts of 1,000                   |
| The adapter does not repeat                            | 174 of 174 conflicts ended as another error       |
| A server refuses everybody                             | Right proofs not accepted, run not valid          |

The fault for SAML was not noticed at first, because the fault itself was built wrongly. It was corrected and run again.

### The real password hash

The three parts of the sign-ups ran once more on PostgreSQL with the password hash of the library: 3,000 sign-ups, 0 duplicate users, one working password for each address, 0 misses. So the cheaper hash did not hide anything there. The other parts and the other databases ran with the cheaper one only.

### The first run on PostgreSQL

0 cross-realm accepts, 0 duplicate users. 58 of 5,000 right proofs were refused: 43 could not be checked, 14 got no settings in time, and once authentik answered 503. The logs of that run did not say why the 43 failed. A smaller run, with authentik's database slowed down on purpose, had 10 of the same refusals and exactly 10 lines about keys that came too late. So that is the likely cause, not a proven one. 48 of 50 people got a user through a company. 170 conflicts: 102 repeated with success, 68 answered "try again".

## Findings that are not in the mark

| Finding                                                           | PostgreSQL 16 | MariaDB 11.8 | MariaDB 12.3 | Galera, one writer |
| ----------------------------------------------------------------- | ------------- | ------------ | ------------ | ------------------ |
| SAML answer sent twice at once: both accepted, of 200             | 0             | 0            | 0            | 0                  |
| OIDC code sent twice at once: both accepted, of 200               | **80**        | **58**       | **57**       | **55**             |
| Link for a new password sent twice at once: both accepted, of 200 | 0             | 0            | 0            | 0                  |
| Closed sign-ins accepted by the next request, of 1,000            | 0             | 0            | 0            | 0                  |

- **An OIDC answer can be used twice** if both come at the same moment (S-045). Both gave the same person a sign-in. The library reads the saved start of the sign-in first and deletes it afterwards, so two requests can both find it (read in the code).
- **The keys of a provider are fetched again at each sign-in,** with a limit of 5 seconds (S-034, S-045). The library has no option to keep them; the package below it, `jose`, could. Kept keys would have saved 100 of the 320 refusals on PostgreSQL. This was read in the code and not tried.
- **Its settings are fetched each time only** while one of three addresses is not stored with the provider: for tokens, for keys and for signing in. Stored, they are never fetched again. Also read, not tried.
- **An address that somebody else registered and never confirmed** stops the real person (S-033, S-045): with both providers, by SAML and by OIDC, the sign-in ends with `account not linked`.
- **A provider that is removed** (S-045): sign-ins that were made with it go on working. One that is under way fails, and a new one gets a 400.
- **A second sign-up** with the same address gets `USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL`. So it tells that the address is taken, unlike what S-033 wants. With `requireEmailVerification`, the library gives the same answer to both; that was not on here (read in the code, not tried).

## The eight questions of the earlier test

All eight gave the same answer on Node.js 26, on all four setups; only the deliberate mistakes ran on PostgreSQL alone: the same address in every realm, sign-ins of other realms refused, a real mistake noticed, the filter of the adapter that holds alone, repeats that work, a sign-up that joins our transaction (0 users after taking it back, 1 after saving), 20 sign-ups at once that make one user, and mixed requests that keep their realm.

## What was not tested, and why

- **Real company services,** such as Microsoft Entra and Okta, and real phones and security keys: they need outside accounts or devices.
- **A passkey answer for another realm** was refused because that realm had no such challenge. So its signature and its origin were never looked at there.
- **`pipelining: false`** in the `mariadb` driver. The test used the default, which is on. The framework is to turn it off, because of an open fault in the driver (its report 373).
- **MariaDB 12.3 on Galera,** and nodes that fail while people sign in.
- **Speed.** The computer did other work at the same time.

## What this means

The numbers allow this: realms stay apart and nobody gets two users, on all four setups. That is the part that could have ruled Better Auth out. Both reasons for "failed" have to do with turning people away, not with letting them in.

Whether IDN-03 changes is not for this report. The options, and what each would need as proof:

| Option                                                                                                | What it would need as proof                                                                                                                |
| ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Keep Better Auth, and store the addresses of a provider with it, so that its settings are not fetched | The company part again with stored addresses: 50 of 50 on all setups. The extra run had that on PostgreSQL alone, without stored addresses |
| The same, and change the library so that it keeps the keys and takes an OIDC answer away first        | The part above, and 0 of 200 OIDC answers accepted twice. Somebody has to carry the change, or the library takes it                        |
| Better Auth for passwords and passkeys, a client of our own for companies (IDN-15)                    | The company part, the mixed requests with OIDC and SAML, and the answers sent twice, all with the new client                               |
| Another library for all                                                                               | This whole test, and the eight questions                                                                                                   |

Three writers on Galera stay experimental in each of them.

## How to repeat it

1. Start the two providers, each with a realm that offers SAML and OIDC, and the database with `READ COMMITTED`.
2. Run two servers with five instances of Better Auth, one adapter for all. It adds the workspace to each statement, stores only the hash of a session token, and repeats a transaction as a whole after a conflict, 3 times at most.
3. Make the passkeys with the virtual device of Chromium.
4. Send the parts above, with a fixed seed. Read the rows afterwards with a connection of its own.
5. Break each of the five things on purpose, and see that the test notices it.

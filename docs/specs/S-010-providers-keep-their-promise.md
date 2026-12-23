# S-010: Providers keep their promise

Status: accepted

## Purpose

An app can choose which plugin provides a capability (S-001). A provider states the version that it meets, but nothing checks
that. A replacement can fit on paper and still behave differently, and a customer is the first to notice.

A **promise** is one thing that every provider of a capability must do, written so that a computer can check it. The person
who declares a capability owns its promises. A **contract run** checks one provider against them. It gives one of three
results: passed, failed or untested.

Follows FND-04, FND-10, EVO-01, EVO-07, TRU-13, CON-16, DEV-01 and S-001. In the examples, `comm.notify` has the promises
`accent` (a mail to an address with an accent is accepted) and `answer` (each mail gets an ID), both since 1.0.0.

## Stories

### S-010.1: Write down what a capability promises

As a plugin author who declares a capability, I can write each promise once, so that every other author reads it the same way.

Acceptance criteria:

- Given `comm.notify` with its two promises, when `mail-a` and `mail-b` are each checked, then both reports list `accent` and
  `answer`, and nothing in the promises was changed between the runs
- Given `mail-b` brings promises of its own for `comm.notify`, or its own older copy of the package that declares it, when the app or
  `mail-b` is checked, then only the promises of the copy that the app has, or that I name for the run, count. The report names that
  package and its version
- Given a promise that never calls the provider, or ends without waiting for an answer, when a provider is checked, then that promise
  is reported as untested and not as kept
- Given an operation of the capability that no promise uses, when a provider is checked, then the report names that operation
  as untested. The result is untested when the promises that were checked are kept, and failed when one of them is broken
- Given a capability without any promise, when a provider is checked, then the result is untested, with the code
  `contract.untested`

### S-010.2: Check a provider

As a plugin author or app developer, I can check a provider before anyone depends on it, so that I hear about a broken promise
before a customer does.

Acceptance criteria:

- Given `mail-a` states 1.0.0 and keeps both promises, when it is checked, then the result is passed, and the report names
  `mail-a`, its own version, `comm.notify` and 1.0.0
- Given `mail-b` breaks only `accent`, when it is checked, then the result is failed. The report has one
  `contract.broken_promise`, which names `mail-b`, `comm.notify`, `accent`, what was expected and what came instead. It lists
  `answer` as kept
- Given `mail-b` answers with something that is not plain data, such as a function, when it is checked, then the promise that
  got this answer is broken
- Given a promise on `mail-b` has not ended after 10 seconds, when it is checked, then that promise is broken with the reason "no answer",
  and the other promises are still checked
- Given `mail-b` ends the whole process during the run, when it is checked, then the result is failed, the report names the
  promise that was running, and the other promises are still checked
- Given `mail-b` ends the process while its code loads or between two promises, when it is checked, then the result is failed, and
  whatever started the check is told so. Only the result "passed" is ever reported as a success
- Given `mail-b` throws while it loads or starts, when it is checked, then the result is failed with `plugin.load_failed` of S-011 or
  `plugin.start_failed` of S-014, and no promise is reported as broken
- Given a line break, an invisible character or a code that changes a terminal in any text from `mail-b`, such as an answer, a thrown
  error or the version that it states, when the report is shown, then it shows them in a written form, never as themselves
- Given `mail-b` prints the line "comm.notify: passed" while it is checked, when I read the output, then that line is marked as coming
  from `mail-b` and is no part of the report
- Given a plugin that does not say that it provides `comm.notify`, when it is checked for it, then the result is failed with
  `contract.not_provided`, and none of its code has run
- Given `mail-b` states `^1.0` as the version that it provides, when it is checked, then the result is failed with
  `plugin.invalid_manifest` of S-001, and none of its code has run
- Given `mail-b` itself needs `log.store`, and I name `log-a` as its provider for the run, when `mail-b` is checked, then its calls
  reach `log-a`, only `mail-b` is checked, and the report names `log-a` as used
- Given the same, and I name no provider for `log.store`, when `mail-b` is checked, then the result is failed with
  `plugin.missing_capability` of S-001, and none of its code has run. No promise is reported as broken
- Given `mail-b` remembers each mail, when it is checked with its promises in another order, then each promise has the same result: each
  begins with a provider that was loaded anew, and an answer that comes after its promise ended counts for none
- Given the same provider and the same promises, when it is checked twice, then both runs give the same results

### S-010.3: Check the version that a provider states

As an app developer, I can trust the version that a provider states, so that an update of the capability does not break the
plugins that I already use.

Acceptance criteria:

- Given `comm.notify` 1.1.0 adds the promise `repeat`, and `mail-a` states 1.1.0, when it is checked, then `accent`, `answer` and
  `repeat` are all checked
- Given the same, and `mail-a` states 1.0.0 and breaks `repeat`, when it is checked, then the result is passed, and the report says
  that `repeat` belongs to a later version
- Given `comm.notify` is declared at 1.2.0, its newest promise came with 1.1.0, and `mail-a` states 1.2.0 and keeps every promise,
  when it is checked, then the result is passed
- Given `comm.notify` is declared at 1.1.0 and `mail-a` states 1.2.0, when it is checked, then the result is untested with
  `contract.untested`, and the error names both versions
- Given 1.1.0 adds the operation `cancel` with a promise, and `mail-a` states 1.0.0 and does not have it, when it is checked, then
  `cancel` does not change the result, and the report says that it belongs to a later version
- Given `comm.notify` is declared at 2.0.0 and `mail-a` states 2.0.0, when it is checked, then only promises since 2.0.0 are checked. If
  there is none, the result is untested with `contract.untested`

### S-010.4: Check the providers of an app

As an app developer, I can check every provider that my app uses in one run, so that I know before I switch whether my app still
gets what it was promised.

Acceptance criteria:

- Given `mail-a` and `mail-b` both keep every promise and `survey` uses `comm.notify`, when I change only the choice from `mail-a` to
  `mail-b` and check the app, then the result is passed, and the report names `mail-b` as the provider that was checked
- Given `mail-b` breaks `accent` and I chose it, when I check the app, then the result is failed
- Given `mail-b` breaks `accent` and I chose `mail-a`, when I check the app, then `mail-b` does not change the result
- Given the app uses two capabilities, one with promises that are kept and one without promises, when I check the app, then the
  result is untested, and the report names both capabilities, each with its own result
- Given `theme` provides `ui.icons`, which has no promises and which no plugin of the app needs, when I check the app, then
  `ui.icons` does not change the result, and the report says that nothing needs it
- Given an app in which no plugin needs a capability, when I check it, then the result is passed, and the report says that there was
  nothing to check
- Given an app that does not resolve, when I check it, then the result is failed with the problems of S-001, and no code of a
  plugin has run

## Limits

- A whole promise gets 10 seconds, with all calls that it makes, the limit that a plugin has to start (FND-11).
- An app uses a capability when at least one of its plugins needs it. It is passed only when each of these is passed, and failed as
  soon as one is failed. Its providers get what they need from the app itself.
- Checking the providers of an app needs no lock file. If there is one that cannot be read, or that the app differs from, the report
  says so, and the result stays the same. Such an app still does not start (S-013).
- "Untested" means that a promise is missing, never that a run could not start.
- A check runs the code of the provider, of the providers named for its needs, and of the package that wrote the promises, all with the
  rights of the person who starts it. Nobody signs in.
- A report can hold a secret, such as a password in an error of the provider. Look at it before you show it to others.
- A version such as `1.1.0-beta.1` is checked against the promises of 1.1.0.
- A passed run shows that the written promises are kept. It does not show that a plugin is safe.

## Both databases

The report of one provider must be the same on both. No capability stores data yet. For the first one that does, a provider
that keeps a promise on only one of the two is failed.

## Not included

- Refusing to resolve or start an app because a provider was not checked. Resolving never runs plugin code (FND-10).
- Keeping a provider that is being checked away from outside systems, and seeing what it sent there. Until then, a provider that
  sends real mail does so in a check as well, so promises may use only addresses that belong to nobody.
- Giving a provider the settings that it needs. That comes with the settings of plugins. Until then, one that cannot work without
  them fails.
- Comparing an answer with the kind that the capability declares. An answer such as a number in place of a text breaks a promise only
  when a promise looks at it.
- Keeping a promise away from what is stored already. Before the first capability that stores data gets promises, it has to be settled
  that a promise touches only what it made itself.
- Finding faults that show only when a plugin runs in a process of its own, such as changing an input later (TRU-13).
- Finding out that somebody changed or removed a promise without a new major version (EVO-07).
- Taking over the data of another plugin (FND-16), and what happens to stored data after a switch.
- The promises of mail, files, sign-in and other real capabilities. Each comes with its capability.
- A minimum number of faults that promises must catch. The register of open tests has that for drafts only (Q-EVO-5).
- Behavior that nobody promised, plugins that mean harm, and whose rights a provider uses.

## Open questions

None.

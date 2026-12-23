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
- Given an operation of the capability that no promise uses, when a provider is checked, then the report names that operation
  as untested, and the result is not "passed"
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
- Given `mail-b` does not answer within 10 seconds, when it is checked, then that promise is broken with the reason "no answer",
  and the other promises are still checked
- Given `mail-b` ends the whole process during the run, when it is checked, then the result is not "passed"
- Given `mail-b` answers with a text that holds a line break and the word "passed", when a promise breaks on it, then no line of
  the report starts with text from that answer
- Given a plugin that does not say that it provides `comm.notify`, when it is checked for it, then the result is failed with
  `contract.not_provided`, and none of its code has run
- Given the same provider and the same promises, when it is checked twice, then both runs give the same results

### S-010.3: Check the version that a provider states

As an app developer, I can trust the version that a provider states, so that an update of the capability does not break the
plugins that I already use.

Acceptance criteria:

- Given `comm.notify` 1.1.0 adds the promise `repeat`, and `mail-a` states 1.1.0, when it is checked, then `accent`, `answer` and
  `repeat` are all checked
- Given the same, and `mail-a` states 1.0.0 and breaks `repeat`, when it is checked, then the result is passed, and the report says
  that `repeat` belongs to a later version
- Given `mail-a` states 1.2.0, and the promises go up to 1.1.0, when it is checked, then the result is untested with
  `contract.untested`, and the error names both versions
- Given `mail-a` states 2.0.0, when it is checked, then the promises of 1.x are not checked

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
- Given an app that does not resolve, when I check it, then it reports the problems of S-001, and no code of a plugin has run

## Limits

- A promise gets 10 seconds, the limit that a plugin has to start (FND-11).
- An app is passed only when each capability it uses is passed. It is failed as soon as one is failed.
- A check runs the provider's code with the rights of the person who starts it. Nobody signs in.
- A passed run shows that the written promises are kept. It does not show that a plugin is safe.

## Both databases

The report of one provider must be the same on both. No capability stores data yet. For the first one that does, a provider
that keeps a promise on only one of the two is failed.

## Not included

- Refusing to resolve or start an app because a provider was not checked. Resolving never runs plugin code (FND-10).
- Keeping a provider that is being checked away from outside systems, and seeing what it sent there. Until then, a provider that
  sends real mail does so in a check as well.
- Finding out that somebody changed or removed a promise without a new major version (EVO-07).
- Taking over the data of another plugin (FND-16), and what happens to stored data after a switch.
- The promises of mail, files, sign-in and other real capabilities. Each comes with its capability.
- A minimum number of faults that promises must catch. The register of open tests has that for drafts only (Q-EVO-5).
- Behavior that nobody promised, plugins that mean harm, and whose rights a provider uses.

## Open questions

None.

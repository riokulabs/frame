# S-053: The same results everywhere

Status: accepted

Decisions used: DAT-01, DAT-15, DEV-08, EVO-09, CON-16

## Purpose

Mia wrote the plugin `overdue`, which lists rentals that are late. She has one of the two databases. A customer has the other, and there
a name with "é" is missing from the list.

The **conformance test** runs the same work on each **setup**, and compares the answers. An error is an answer too, and so is what is
stored afterwards. A setup is a database with its version: PostgreSQL, MariaDB, or a Galera cluster of three servers. The result is
passed, failed or untested, as in S-010.

## Stories

### S-053.1: Know it before a customer does

As a plugin author, I can run one test over my plugin, so that it gives the same results at each customer.

Acceptance criteria:

- Given `overdue` with tests of its own, when Mia runs the conformance test, then each of them runs on PostgreSQL and on MariaDB,
  without a change and without being written twice
- Given all answers are the same and her tests pass, when it ends, then the result is passed. The report names each setup that was
  tried, with its version
- Given one answer differs, when it ends, then the result is failed with `conformance.different`. The report names the action or
  question, what was sent, and what each setup answered
- Given a test of hers fails in the same way everywhere, when it ends, then the result is failed too
- Given the same plugin and the same setups, when she runs it twice, then both runs give the same result
- Given an app developer runs it over an app, when it ends, then it covers the app and all its plugins, and names the owner of what
  differs

### S-053.2: Have the rare cases tried for me

As a plugin author, I get the cases that I would not think of, so that I do not have to know both databases.

Acceptance criteria:

- Given a collection of `overdue`, when the test runs, then it saves and finds records with values that databases treat differently, for
  each type of field: accents, capitals, spaces at the end, signs outside the usual alphabets, empty values, the smallest and largest
  number, and equal values in a sorted list
- Given an action that changes a record, when two people run it at the same moment, then the end is one that running them one after the
  other could give, on each setup
- Given an action, when it is tried, then the inputs are those that Mia gave once for the leak test (S-024.2)
- Given a new field or action, when she runs the test again, then it is tried without a change to the test

### S-053.3: See what was not tried

As a plugin author, I can see what the result does not cover, so that nobody believes more than was shown.

Acceptance criteria:

- Given a computer with only one of the two databases, when the test ends without a difference, then the result is untested, and names
  the other
- Given no cluster of three, when all else passed, then the result is passed, and the report says that the cluster was not tried. Mia
  can add one
- Given an action that could not be tried, for want of an input or since it answers differently twice on the same setup, when the test
  ends, then the result is untested, and names it with the reason. A difference elsewhere still makes it failed
- Given a plugin that says that it does not support MariaDB, when the test ends, then the result counts for PostgreSQL alone and says
  so. If nothing at all was tried, it is untested
- Given an action gives no answer within 10 seconds, or the plugin ends the process, when that happens, then the result is failed, and
  all else is still tried
- Given the test itself is stopped halfway, when somebody looks, then nothing says "passed". What it left behind does not disturb the
  next run

### S-053.4: Trust the framework

As an app developer, I can see what "works on both databases" means, so that I can choose either.

Acceptance criteria:

- Given a new release of the framework, when it is made, then it passed the test on both databases, each in its oldest and newest
  supported version, and on a cluster of three. With untested or failed, there is no release
- Given a release, when I open its documentation, then it lists what was compared, and on which setups
- Given a mistake is put in on purpose for one entry of that list, on one setup, when the test runs, then it fails and names that entry.
  This holds for each entry

## Limits

- The test uses only databases that it made itself. If it is pointed at one that holds anything, it fails with `conformance.not_empty`,
  and changes nothing.
- Two runs at the same time do not disturb each other.
- During the test, nothing is sent to the outside. A plugin that tries gets an error, and the report says so.
- The report shows text of a plugin as in S-010.2, and no password of a database and no secret from the settings.
- New IDs, times of the clock and record numbers are no difference. Speed is none either (S-047).
- A passed test speaks for the setups that it names, and for what it tried.

## Both databases

That is what this is about. A Galera cluster has one server for all changes (DAT-15).

## Not included

- Data of one workspace that another one sees (S-024), the promises of a capability (S-010), and a server that fails (S-052).
- Mistakes that are the same everywhere and that no test of the author finds.
- Refusing to publish or to install a plugin that was not tested.
- Statements that a plugin sends to the database directly: they are compared only as far as an action uses them.

## Open questions

None.

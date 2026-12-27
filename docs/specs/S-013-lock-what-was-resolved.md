# S-013: Lock what was resolved

Status: accepted

## Purpose

S-001 settles which plugin provides each capability from whatever is installed. An update can therefore move a capability to another
plugin, or a server with other versions can do something else than the developer's computer, and nobody decided it.

The **lock file** records what was resolved. It is saved with the app's text, so people see a change before they agree to it, and
an app runs only as it was recorded. Follows FND-07, FND-08, FND-10, FND-11, EVO-12, CON-16, DEV-01, S-001 and S-011. To **lock** an
app is to read its configuration, resolve it, check the keys of its plugins, and write the result to the lock file.

This spec adds a step to loading an app (S-011): after the check of the keys, and before anything else, the app is compared with its
lock file. From then on an app without one is not loaded.

## Stories

### S-013.1: See in review what changed

As an app developer, I can read in the lock file what each plugin does in my app, so that I agree to a change and not only to a list
of versions.

Acceptance criteria:

- Given an app that resolves, when I lock it, then the lock file names each plugin with its version, its key and the capabilities that it
  provides and needs, and each capability with its provider and version. Everything else that a plugin states has a line of its own too
- Given the provider of `comm.notify` changes from `mail-a` to `mail-b` and nothing else, when I lock the app again, then only lines that
  belong to `comm.notify` differ, and the run says that `comm.notify` moved from `mail-a` to `mail-b`
- Given a new version of `survey` needs one capability more, when I lock the app again, then the lock file has a new line for that need, and
  the run names `survey` and the capability
- Given a new version of `survey` states that it adds a field to `ticket`, that it may read all tickets, and that it uses SQL of its own,
  when I lock the app again, then the lock file has a new line for each of the three that says so in words, and the run names `survey`
  and all three
- Given anything that a plugin states, when I read the lock file, then I find what it states, and never only a checksum of it
- Given nothing changed, when I lock the app again, then the file is the same to the last character, and the run says that nothing changed
- Given two people lock the same app with the same packages on different computers, in different folders and on different days, when
  they compare the files, then they are the same to the last character

### S-013.2: Change it only on purpose

As an app developer, I decide when the lock file changes, so that no change slips in while I do something else.

Acceptance criteria:

- Given any app, when it is loaded, checked or started, then the lock file is unchanged, and none is created
- Given an app that does not resolve, when I lock it, then it reports the problems of S-001, and an earlier lock file is unchanged
- Given a mistake in the configuration, a plugin with a missing, wrong or shared key, or one that is made for another framework, when I lock the app, then it fails with the code
  of S-011, and an earlier lock file is unchanged. No code of a plugin has run
- Given the computer stops while the file is written, when I look afterwards, then I find the whole old file or the whole new one
- Given I may not write to the app's folder, when I lock the app, then it fails with `app.lock_not_written` and the reason

### S-013.3: Run only what was agreed

As an app developer, I can rely on a server to run what I agreed to, so that it never behaves differently from what I tried.

Acceptance criteria:

- Given the app and its installed plugins match the lock file, when the app is loaded, then it is loaded
- Given `mail-a` is installed in another version than recorded, or its manifest differs under the same version, when the app is loaded,
  then it fails with `app.lock_mismatch`, and the error names `mail-a` and, for each thing that differs, what was recorded and what was
  found, in the same words as the lock file
- Given the configuration has a plugin or a choice that is not in the lock file, or the other way round, when the app is loaded, then it
  fails with the same code, and the error names it
- Given someone changed the provider of a capability in the lock file by hand, when the app is loaded, then it fails with the same code
- Given three differences, when the app is loaded, then one run names all three
- Given no lock file, when the app is loaded, then it fails with `app.lock_missing`, and the error says how to create one
- Given a lock file that cannot be read, such as one with the marks of a merge that was not finished, when the app is loaded, then it fails
  with `app.lock_invalid`, and the error says to lock the app again
- Given a lock file that has two providers for `comm.notify`, or any other fact twice, when the app is loaded, then it fails with the same
  code, and the error names the fact. Neither of the two is used
- Given a lock file of a newer form than this framework knows, when the app is loaded, then it fails with the same code, and the error
  says that the framework is too old for it
- Given any of these failures, when it ends, then no code of a plugin has run

## Limits

- **While somebody develops** (S-090), a change that they save in the configuration is their decision to lock the app. An installed plugin that differs from
  the lock file is not: S-013.3 holds.
- One lock file for each app. It holds no date, no path of a computer, no setting and no secret.
- Its text has one fact on each line and a fixed order, so that two changes to different plugins can be merged.
- As in S-011, a later step does not begin while an earlier one has a problem. A plugin whose version differs and whose key is shared
  gives only `plugin.duplicate_key`.
- Checking providers (S-010) needs no lock file, neither for one alone nor for those of an app: people check a choice before they lock it.
- Line ends that a tool changed on the way are not a difference.
- The file carries the number of its form. The framework reads the current one and the one before it (EVO-12). There is only one so far.
- Any text from outside the framework, such as a name, a version or the lock file itself, is shown in a report as S-011 says, and is
  written to the lock file so that it cannot add a line of its own.
- Nobody signs in. Whoever can change the lock file can also change the app.

## Both databases

No difference: nothing here needs a database.

## Not included

- Noticing that the code of a plugin changed while its version and its manifest did not. For packages, the package manager's own lock
  file covers that. For plugins inside the app, the change is visible in the app's own text.
- The order of hooks, and the order in which plugins start. Both join the file with the specs that define them.
- Locking by itself while somebody develops, whenever the configuration changes.
- Installing or updating packages, and judging whether a new version is good or safe.
- Asking for a separate yes when a plugin states more than before (TRU-09).

## Open questions

None.

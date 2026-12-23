# S-014: Start and stop plugins

Status: accepted

## Purpose

A plugin may have to get ready before it works, and to finish before it goes. Without an order, one plugin calls another that is not
ready. Without limits, an app waits for ever. Without a rule for a failure half way, an app runs with a part missing.

After an app is loaded (S-011), it is **started**: each plugin that wants to gets ready, one after another. The app is **running** when
all of them are. When it is **stopped**, each plugin finishes in turn. It has **ended** when its process is gone, and with it everything
that a plugin still had open. Follows FND-05, FND-11, OPS-04, OPS-07, CON-16, DEV-01, S-001 and S-011.
In the examples, `survey` needs `comm.notify`, and `mail-a` provides it.

## Stories

### S-014.1: Start in an order that works

As a plugin author, I can use the plugins that mine needs from its first moment, so that I do not have to wait for them myself.

Acceptance criteria:

- Given `survey` and `mail-a`, when the app is started, then `mail-a` is ready before `survey` begins, whatever their order in the
  configuration
- Given `survey` calls `comm.notify` while it starts, when the app is started, then `mail-a` answers
- Given plugins that do not need each other, when the app is started twice, then the order is the same both times
- Given a plugin that has nothing to do at the start, when the app is started, then that is no error
- Given `mail-a` needs something that `survey` provides, and `survey` needs `comm.notify`, when the app is resolved, then it fails with
  `plugin.circular_need`, the error names the circle from plugin to plugin, and no code of a plugin has run

### S-014.2: Start completely or end

As an app developer, I get a running app or one clear error, so that no server runs with a part missing.

Acceptance criteria:

- Given every plugin gets ready, when the last one is, then the app says that it is running, and never before
- Given `survey` throws while it starts, when the app is started, then it fails with `plugin.start_failed`, and the error names `survey` and
  the reason. `mail-a`, which was ready, is stopped. The app never says that it is running
- Given `survey` is not ready after 10 seconds, when the app is started, then the same happens with the reason "not ready in time", and
  `survey` is told that nobody waits for it any more
- Given `survey` opened a port and is not ready after 10 seconds, when `mail-a` has stopped, then the app ends at once and reports a
  failure. Nothing answers on that port any more, whether `survey` listened to the message or not
- Given `survey` fails to start, when the app ends, then plugins that would have come after it were neither started nor stopped, and
  `survey` itself is not asked to stop
- Given `mail-a` computes for 11 seconds without a pause while it starts, when the app is started, then the error names `mail-a`, and
  `survey` is not started
- Given `mail-a` also fails to stop after that, when the app ends, then the report names both, the failed start first
- Given the database cannot be reached, or is not expanded for this release (S-027), when the app is started, then it waits: no plugin is
  started, it answers no request, it never says that it is running, and it reports the reason. When the database is ready, it goes on by itself
- Given the app waits, when it is asked to stop, then it ends at once and reports success
- Given the database was contracted, and this release is too old for it, when the app is started, then it ends and reports a failure:
  waiting cannot help
- Given only the database of an isolated workspace (S-028) cannot be reached, is not expanded, or was contracted, when the app is started, then
  it starts for all others. It never waits or ends because of that one. Its members get `workspace.unavailable`, the report names the
  reason, and once that database fits this release, it is served without a new start

### S-014.3: Stop in an order that works

As a plugin author, I can finish my work before the plugins that mine needs are gone, so that nothing is cut off half way.

Acceptance criteria:

- Given a running app, when it is stopped, then the plugins stop one after another, in the reverse order of the start
- Given `survey` calls `comm.notify` while it stops, when the app is stopped, then `mail-a` answers
- Given `survey` throws while it stops, when the app is stopped, then `mail-a` is still stopped, and the report has `plugin.stop_failed` with
  the name `survey` and the reason
- Given `survey` has not finished after 5 seconds, when the app is stopped, then `mail-a` is stopped next, and the report has the same code
  with the reason "not finished in time"
- Given every plugin finishes, when the last one has, then the app ends and reports success, also when a plugin left something open. With
  any `plugin.stop_failed` it ends and reports a failure

### S-014.4: End in a known time

As an app developer who runs an app, I know how long a stop takes at most, so that I can replace a version without waiting for ever.

Acceptance criteria:

- Given 20 plugins that each need 4 seconds to stop, when the app is stopped, then it has ended after 40 seconds, and the report names every
  plugin that did not finish or was not asked
- Given a stop is under way, when a second one is asked for, then the app ends at once, and the report names what did not finish
- Given `survey` is starting, when the app is asked to stop, then `survey` is told, no further plugin starts, those that are ready are
  stopped, and the app never says that it is running
- Given an error in a running app that nobody caught, when it happens, then the app stops in the same way within 5 seconds in all, and
  reports a failure with that error's message and the place in the code
- Given that error also carries `Key (email)=(ana@example.com) already exists.` in a field of its own, when it is reported, then the
  report does not show that text, and says that something was left out

## Limits

- **The steps before an app runs,** in this order: read the configuration, resolve, check the keys of the plugins (S-011), compare with the
  lock file (S-013), check the settings (S-012), merge the schema (S-021), load the code (S-011), make the catalog (S-022), check the roles
  (S-025), look at the database (S-027), start the plugins. A step reports all that it found. If that holds a problem, no later step runs. A
  warning is no problem.
- The wait for a database has no limit. The time for a start counts only for plugins. "The database" in S-014.2 means that of
  the control plane and the shared one (S-028). The app starts only when both are ready.
- 10 seconds for each start, 5 seconds for each stop, 40 seconds for a whole stop, and 5 seconds after an error that nobody caught.
  The first two and the last are from FND-11, the 40 seconds from OPS-04.
- No limit for a whole start. It is at most 10 seconds for each plugin. The stop after a failed start has the 40 seconds of any stop.
- Code that never gives control back cannot be stopped from inside the same process. There these limits do not help, and whatever
  runs the app has to end it.
- A plugin starts only once and stops at most once in the life of an app.
- Of any error, whether from a plugin, the framework or a driver, a report shows only the message and the place in the code, as S-011
  shows foreign text. The same holds for an error inside an error. Other fields can hold a customer's data (OPS-07).
- A message can hold such data too. Nothing here can tell, so reports are for those who run the app, and never part of a reply.
- Nobody signs in. Whoever runs the process can stop it.

## Both databases

No difference.

## Not included

- Answering requests, jobs, and the time that a load balancer gets (FND-11, OPS-04). They take their place before
  and after the plugins, within the same 40 seconds.
- An outside service that is down. A plugin should start without it and say so later. That is a rule for authors, and it cannot be
  enforced here.
- Starting several plugins at the same time, and starting or stopping one plugin while the app runs.
- Cleaning up outside the process what a plugin that failed to start left behind, such as a file. It has to do that itself.
- Keeping an error inside one request from stopping the app. The spec for answering requests has to settle that.
- The order of plugins in the lock file.

## Open questions

None.

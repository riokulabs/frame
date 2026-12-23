# S-001: One provider for each capability

Status: accepted

## Purpose

A developer puts an app together from plugins by different authors. A survey plugin leaves its mail to another plugin.
Nothing settles which one sends it, or tells the developer that none can.

A **capability** is a named service that one plugin provides and others use, such as `comm.notify`. To **resolve** an app
is to settle, before it runs, which enabled plugin is the **provider** of each capability. A **developer** writes an app or
a plugin. The plugins named below are enabled, unless a criterion says otherwise.

Follows FND-04, FND-08, FND-09, FND-10, CON-16, DEV-01 and RFC 5.

## Stories

### S-001.1: Declare, provide and use a capability

As a developer, I can say which capabilities my plugin provides and needs, so that it works with plugins whose authors I
have never met.

Acceptance criteria:

- Given `comm.notify` is declared at 1.2.0, `mail-a` provides 1.2.0 and `survey` needs `^1.0`, when `survey` calls it,
  then `mail-a` receives the call and `survey` receives its answer
- Given nobody declared `comm.fax`, but `mail-a` provides it at 1.0.0 and `survey` needs `^1.0`, when the app is resolved,
  then it succeeds and the result names `mail-a`: resolving compares only what the plugins state
- Given `survey` does not say that it needs `comm.notify`, when it calls it, then the call is refused with
  `plugin.undeclared_capability`, `mail-a` receives nothing, and the error names `survey`, `comm.notify` and the missing line
- Given a plugin provides the range `^1.0` instead of an exact version, or needs version `latest`, when the app is resolved,
  then it fails with `plugin.invalid_manifest`, and the error names the plugin, the capability and the value
- Given a plugin whose code writes a file when loaded, when the app is resolved, then that file does not exist: resolving
  never runs plugin code
### S-001.2: See and choose the provider

As a developer, I can see and choose which plugin provides each capability, so that only my own choice changes it.

Acceptance criteria:

- Given only `mail-a` provides `comm.notify` and I chose nothing, when the app is resolved, then the result names `mail-a`
  as its provider
- Given `mail-a` and `mail-b` both provide it and my configuration chooses `mail-b`, when the app is resolved, then the
  result names `mail-b`, and a call from `survey` reaches `mail-b` and never `mail-a`
- Given that app, when I list its plugins in another order and resolve again, then the result is the same
- Given that app, when I change only the choice to `mail-a` and resolve again, then calls from `survey` reach `mail-a`, and
  no code of the app or a plugin has changed
- Given I chose a plugin that is not enabled, or that does not provide `comm.notify`, when the app is resolved, then it fails
  with `plugin.invalid_choice`, even if one other plugin provides it. The error names the capability, my choice and the
  plugins that I can choose
### S-001.3: Hear about a missing provider

As a developer, I am told before the app runs that nothing provides a capability, so that a customer is not the first to
notice.

Acceptance criteria:

- Given `survey` needs `comm.notify` `^1.0` and no plugin provides it, when the app is resolved, then it fails with
  `plugin.missing_capability`. The error names `survey`, `comm.notify` and `^1.0`, and says to enable a provider or disable
  `survey`
- Given `mail-a` is the only provider, at 1.2.0, and `survey` needs `^1.3`, when the app is resolved, then it fails with
  `plugin.incompatible_capability`. The error names both plugins, the version and the range, and says that one must change
- Given I chose `mail-a` at 1.2.0, `mail-b` provides 1.3.0 and `survey` needs `^1.3`, when the app is resolved, then it fails
  with the same code: my choice is never replaced by another provider. The error says that choosing `mail-b` solves it
### S-001.4: Hear about two providers

As a developer, I am told before the app runs that two plugins provide the same capability, so that I decide and not chance.

Acceptance criteria:

- Given `mail-a` and `mail-b` both provide `comm.notify`, `survey` needs it and I chose nothing, when the app is resolved,
  then it fails with `plugin.several_providers`. The error names the capability, both providers and `survey`, and says where
  to write the choice
- Given the same two and no plugin that needs it, when the app is resolved, then it fails with the same code, and the error
  says that no plugin needs it
- Given both provide it, but only `mail-a` in a version that `survey` can use, when the app is resolved without a choice,
  then it fails with the same code: a choice is never made for me
### S-001.5: Get one clear report

As a developer, I get one report for each capability that has a problem, all in one run, so that I do not chase a fault
that another one caused.

For one capability, a run reports only the first of these codes that applies: `plugin.invalid_manifest`,
`plugin.invalid_choice`, `plugin.missing_capability`, `plugin.several_providers`, `plugin.incompatible_capability`.

Acceptance criteria:

- Given one capability has no provider and another has two, when the app is resolved, then one run reports both, each with its
  own code
- Given `survey` needs `^1.3` and `alerts` needs `^2.0` of the same capability, when resolving fails on it with any code but
  `plugin.invalid_manifest`, then the error names both plugins and both ranges
- Given `mail-a` 1.2.0 is the only provider, `survey` needs `^1.3` and `alerts` needs `^2.0`, when the app is resolved, then
  the error says that the version fits neither
- Given `mail-a` 1.2.0 is the only provider, `survey` needs `^1.0` and `alerts` needs `^2.0`, when the app is resolved, then
  the error says that the version does not fit `alerts`, and does not say so of `survey`
- Given `mail-a` 1.2.0 and `mail-b` 1.3.0 provide it, `survey` needs `^2.0` and I chose nothing, when the app is resolved,
  then only `plugin.several_providers` is reported, and the error says that neither version fits `survey`
- Given I chose `mail-b`, which is not enabled, and no enabled plugin provides it, when the app is resolved, then only
  `plugin.invalid_choice` is reported, and the error says that there is no plugin to choose
- Given I chose `mail-b`, which is not enabled, `mail-a` provides 1.2.0 and `survey` needs `^1.3`, when the app is resolved,
  then only `plugin.invalid_choice` is reported. The error lists `mail-a` and says that its version does not fit `survey`
- Given `mail-a` is the only provider and states `^1.0` as its version, when the app is resolved, then only
  `plugin.invalid_manifest` is reported for that capability
- Given two plugins each state an invalid version for the same capability, when the app is resolved, then both are named
- Given any failure in this spec while resolving, when it ends, then there is no result that the app could run with
## Limits

- One provider for each capability in an app.
- A provider states one exact version. A need is a range, read as npm reads it: `^1.2` accepts 1.2.0 and 1.9.0, not 2.0.0;
  `^0.3` accepts 0.3.5, not 0.4.0.
- No limit on the number of plugins or capabilities, and no speed target.
- Resolving needs no sign-in. Whoever can change the app's files can change the choice.
## Both databases

No difference: nothing here reads or writes a database.

## Not included

- Checking that a provider does what a capability promises, or that the capability or its version was declared. The first
  needs the contract tests (FND-04). Until they exist, a swap is not proven safe.
- Saving the result, and comparing it when the app starts (FND-08, FND-11).
- Optional needs, one provider with two major versions, and capabilities that the core supplies.
- The start order of plugins, plugins that need each other in a circle, and two plugins with the same key.
- Naming known providers that are not enabled, as the example error in RFC 5 does.
- The mail and file storage capabilities themselves, and moving what an old provider holds.
- Several plugins adding to one place, finding and installing plugins, and protection against harmful ones.
## Open questions

None.

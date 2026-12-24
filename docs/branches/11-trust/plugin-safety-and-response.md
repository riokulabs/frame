# Plugin safety and vulnerability response

Version 1 controls where plugin code comes from and shows what it says it needs. It does not contain a plugin that is already running (FND-05).

## Permission manifest

Each plugin declares what it uses in the `uses` part of its static manifest (FND-10):

- Collections and actions, with read or write
- Secrets, by name and purpose
- Outside hosts
- Raw SQL, child processes, native modules and file system access
- Personal data stored outside collections

| Moment             | What happens                                                                      |
| ------------------ | --------------------------------------------------------------------------------- |
| Publish            | A lint compares imports and calls with the manifest                               |
| Install or upgrade | The CLI shows the manifest, or the difference from the installed version          |
| CI                 | The build fails if the manifest grew without a change to the approved copy in Git |
| Run                | Core services check the manifest and log or reject undeclared use                 |

These checks catch mistakes and make changes visible. A hostile plugin can avoid them, because it shares the process. The interface must use the words "declares" and "requests", never "is limited to".

## What an operator should know

**Trust a plugin as you trust your app's own code.**

- All plugins run in one process with the app. The framework gives a plugin only its own settings. But the plugin's code can read the environment of the process, and every file that the process can read. The password of the database can be among them.
- Commit both lock files: `plugins.lock.json` and the one of the package manager. Ours does not notice that the code of a plugin, or a field in its schema file, changed while its version stayed the same ([S-013](../../specs/S-013-lock-what-was-resolved.md)). The lock file of the package manager has to do that.

## Installing packages

npm 12 changed the defaults in our favor. [Lifecycle scripts, implicit native builds, Git sources and remote URLs](https://github.blog/changelog/2026-07-08-npm-install-time-security-and-gat-bypass2fa-deprecation) now run or resolve only when allowed. The framework builds on this:

- First-party packages have no install scripts and must work with them off. This includes native modules, which need prebuilt files.
- Project templates require npm 12 and commit the script allowlist.
- The lockfile is required, and CI installs only from it.
- Updates wait seven days, except for security fixes.
- A new runtime dependency in core needs a written reason and a named owner.

## Publishing our packages

1. CI builds from the protected branch of the release, and an experimental one from `main` or a pull request (EVO-14). It proves its identity to npm with trusted publishing. No long-lived token exists.
2. CI can only stage a version. [Staged publishing](https://github.blog/changelog/2026-05-22-staged-publishing-and-new-install-time-controls-for-npm) keeps it uninstallable until a maintainer approves it with two-factor authentication. From the first beta on, experimental releases go out without this approval, and never under the tag `latest` (TRU-10).
3. The release carries provenance, a changelog and a software bill of materials (SBOM).

This needs [npm 11.15 or later](https://github.blog/changelog/2026-05-22-staged-publishing-and-new-install-time-controls-for-npm) in CI. It is also becoming necessary: npm [expects to end](https://github.blog/changelog/2026-07-08-npm-install-time-security-and-gat-bypass2fa-deprecation) direct publishing with tokens that skip two-factor authentication around January 2027.

Provenance shows where a package was built. It does not show that the code is safe. We add no signature system of our own.

## How a sandbox could come later

Three rules now keep the option open (TRU-13):

1. Plugin interfaces are asynchronous and pass plain data, not live objects.
2. Plugins reach the core only through the context they receive.
3. Contract tests can run a plugin across a message boundary.

A plugin that passes the third test could later run in another process or a WebAssembly runtime. Raw SQL, transaction hooks and admin interface code would stay trusted. A worker thread is not a security boundary. Until a sandbox exists, untrusted code should run as an outside service that uses webhooks and a scoped token. That works from version 1.

## Reporting and fixing (TRU-14)

This is the plan. The way to report a security problem comes later.

| Step                                                                | Target                                         |
| ------------------------------------------------------------------- | ---------------------------------------------- |
| Private report through GitHub, or an email address in `SECURITY.md` | Acknowledge in 3 working days                  |
| Severity and affected versions                                      | 7 days                                         |
| Fix for critical or exploited problems                              | 7 days                                         |
| Fix for high severity                                               | 30 days                                        |
| Public advisory with a CVE number                                   | With the fix; 90 days at the latest by default |

The same process covers first-party plugins. For a listed third-party plugin, we contact its author and publish an advisory. The CLI has an `audit` command that compares installed versions with advisories. Fixes go to at most two supported majors (EVO-11).

## EU Cyber Resilience Act

This is a reading of the rules, not legal advice. The Commission's [2026 guidance](https://eur-lex.europa.eu/eli/C/2026/6013) is itself not binding.

| Situation                                               | Likely position                                              |
| ------------------------------------------------------- | ------------------------------------------------------------ |
| Free open source                                        | Not placed on the market                                     |
| A company that sells a product built with the framework | Probably a manufacturer; it needs our SBOM and support dates |

The act applies in full from December 11, 2027. Manufacturers have had to [report since September 11, 2026](https://digital-strategy.ec.europa.eu/en/policies/cra-reporting). Stewards [report from December 11, 2027](https://digital-strategy.ec.europa.eu/en/policies/cra-reporting), with the same deadlines.

| Event                            | Early warning | Notification | Final report                     |
| -------------------------------- | ------------- | ------------ | -------------------------------- |
| Actively exploited vulnerability | 24 hours      | 72 hours     | 14 days after a fix is available |
| Severe incident                  | 24 hours      | 72 hours     | One month after the notification |

Reports go through ENISA's Single Reporting Platform. We prepare the contact list, decision log and notice texts before version 1, because a first incident leaves no time to write them.

## Depends on

- FND-04, FND-05: define capabilities and in-process trust.
- FND-03: most code arrives as plugins, so this is the main supply path.
- TRU-01: secrets are requested by name.

## Affects

- Foundation: the plugin context and loader check `uses` (FND-10).
- Evolution: security fixes cover two majors.
- Developer experience: the CLI gains manifest and audit commands.

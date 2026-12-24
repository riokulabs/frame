# ADR 0011: Five kinds of release, each cut from main and merged back

Status: accepted, 2026-12-24

Register ID: EVO-14 (new), TRU-10 (new wording, stays Recommended)

Replaces: "Publish through OIDC and human-approved staging; no install scripts", and the weekly build called `next`

## What made us decide

Nothing said how a release is made, nor what somebody may expect who installs one before it is finished. The owner of the project named the five kinds, wants clear semver with all packages together (EVO-03), and wants a release to be cut from `main`, made on a branch of its own and merged back. The owner also decided that experimental ones go out without an approval.

## Options

| Option                                                          | What it costs                                                                                                           |
| --------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Every change of `main` is released at once                      | Nobody ever tests what is about to become stable, and people update all the time                                        |
| Repairs go to `main` first and are copied to the release branch | Known from large projects. But a repair waits for whatever else is on `main`, and somebody has to remember each copy    |
| **A branch for each release, merged back by the machine**       | A pull request more after each release. A repair of the branch that no longer fits `main` has to be settled by a person |

## Decision

**EVO-14:** there are five kinds of release, and each says what it promises. From the first beta to the finished release it is one branch.

**TRU-10:** publish through OIDC, without a token. A person approves every release but the experimental ones. No install scripts.

### The five kinds

| Kind                   | Version                                                    | Tag on npm          | What it promises                                                          | What the machine refuses                                                                     |
| ---------------------- | ---------------------------------------------------------- | ------------------- | ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Finished (GA)          | `1.2.0`                                                    | `latest`            | For everyday use                                                          | Anything but the last rc: only the number may differ                                         |
| Release candidate (rc) | `1.2.0-rc.1`                                               | `rc`                | Nothing new, changed or removed. For finding faults                       | Every commit that is no `fix`, `docs` or `test`, and every change of what is public (EVO-02) |
| Beta                   | `1.2.0-beta.1`                                             | `beta`              | Complete. A break only where a fault leaves no other way, and it is named | Every `feat`, and a break without its entry in the changelog                                 |
| Alpha                  | `1.2.0-alpha.1`                                            | `alpha`             | Not complete. Things come, change and go                                  | A red `check`                                                                                |
| Experimental (exp)     | `0.0.0-exp.20261224.g1a2b3c4`, `0.0.0-exp.pr1234.g1a2b3c4` | `exp`, `exp-pr1234` | Nothing                                                                   | See below                                                                                    |

- **`latest` belongs to the highest finished release alone.** After each release, a check reads the tags and gives alarm if that is not so. Until the first finished one, it may point to an alpha.
- **A repair of an older major never takes a tag from a newer one.** If `2.0.0` is out, `1.8.4` gets the tag `latest-1`, and its candidate `rc-1`. In the same way, `1.2.1-rc.1` does not take `rc` while `1.3.0-rc.1` is out: a tag always stays with the higher version. (`v1` is no tag for npm, because it reads it as a version.)
- **`0.0.0-exp` is lower than every real version,** so nobody gets one by accident.
- **The commit that only sets the number and writes the changelog** comes from the machine and is allowed in every kind.
- **A patch goes the same way,** with an rc before it. That can become the finished release on the same day. Only a major has a least time as rc, four weeks.
- **An experimental release is not an experiment inside a release.** That one is a part of a finished version that has to be switched on by name (EVO-10).
- **An app with real data never runs an exp.** It may change the database in a way that no later version takes.

### The way of a release

1. **Cut.** A person starts it and names the kind. The machine takes a commit of `main` whose `check` is green, and makes the branch `release/1.2.0`. An alpha has a branch of its own, `release/1.0.0-alpha.3`.
2. **Prepare.** The machine works out the number, sets it in all packages, and writes the changelog.
3. **Prove.** The whole `check`, all databases, the packed packages installed in an empty folder, and an upgrade from the version before.
4. **Release.** The packages wait at npm until the owner has approved them with a second factor. Each goes out after those that it asks for, `@riokulabs/frame` first. If one fails, a new start goes on with the same files where it stopped. Then come the tag `v1.2.0-beta.1` and the page on GitHub.
5. **Merge back.** The machine opens a pull request to `main` with what the branch has got since the last time: repairs, number and changelog.

- **From beta to the finished release it is one branch,** and `main` goes on with the next version meanwhile.
- **A repair of something released** is cut from its tag, `v1.2.0`, and not from `main`. So nothing half-done comes along.
- **On `main` stands the highest number that was released so far,** apart from exp. Merging back `1.2.1` does not lower a `1.3.0-alpha.1`.
- **Merging back takes only the commits that are new since the last time.** `main` takes a pull request as one commit. If the whole branch were merged each time, the lines of the time before would conflict again: that happened in a small trial, and not with the new commits alone.

### The number

- **The machine counts from the highest version for which a first beta was cut,** finished or not, and looks at the commits that `main` got since then. If one of them breaks something, the next version is a major. Otherwise it is a minor, also if there are only repairs.
- **So while `1.2.0-beta.1` is out, an alpha from `main` is `1.3.0-alpha.1`,** or `2.0.0-alpha.1` after a break. It is never lower than something that is out already.
- **A patch is cut from a tag alone,** and has only repairs.
- **As long as the target stays the same, the last number rises:** `1.3.0-alpha.2`, then `1.3.0-beta.1`. If a break comes after `1.3.0-alpha.2`, the next one is `2.0.0-alpha.1`.
- **Until the first beta of `1.0.0`, every release is `1.0.0-alpha.` with the next number,** whatever it brings or breaks. After that beta, the rules above hold.

### Experimental releases

- **Each night from `main`,** if it has changed and its `check` is green. **Or from a pull request,** when somebody who may write to the repository starts it by hand and names the commit that they have read.
- **Exactly that commit is built,** whatever was sent since. A label would not do: it stands on the pull request and not on a commit, so other code could come just before it, and somebody who may not write can set one.
- **They go out without an approval from the first beta on.** Until then, each one is approved like the others. They are never the first version of a package.
- **What builds may not publish, and what publishes runs nothing.** One job builds the packages, with the code of the pull request and no rights. Another takes the finished files as data. It accepts only the names on our list (ADR 10) and a version that begins with `0.0.0-exp`, always names a tag, and refuses `latest`. In the `package.json` of each file it refuses install scripts, `publishConfig`, and a dependency that is an address in place of a version.

### Who may publish

npm knows a publisher by the repository, the name of a workflow file and an environment of GitHub, but not by the branch. Without an environment, whoever may push any branch could put a file of the same name on it and publish.

- **Each of the two workflows has an environment of its own, and GitHub gives both to `main` alone.** npm asks for this environment. So a run on another branch gets nothing, and a change to these files needs all reviews.
- **A release branch is only data for them.** They always run as they stand on `main`, take a branch or a commit as input, and build it in a job without rights.
- **The workflow for releases may only hand packages in to wait.** npm lets us allow that and nothing more, so it cannot publish past the approval.
- **The one for experimental releases may publish, and take its own tags away.** That is the risk that stays: npm does not limit it to one kind of version. What limits it is the job above and the review of the file, and the check of the tags gives alarm.
- **The account of the machine** may open pull requests, and nothing else.

A repair of a security hole is not worked on in the open: the work stays in a private advisory of GitHub until the release is ready, with its candidate tried there.

## What this affects

Directly, and each still holds:

- **TRU-10 → DEV-11** (plugins publish without install scripts): nothing changes for them.
- **TRU-10 → TRU-14** (one process for security problems): a repair is a patch, and goes the short way of an rc on the same day. Only finished releases are repaired. For the others, and so for everything before `1.0.0`, the next one is the repair.

It rests on **EVO-03** (one version for all packages), and changes nothing in it. **EVO-11** stays as it is: at most one major a year, each supported for 24 months.

**Who tries a version before it is finished** with plugins of others gets a complaint from npm: a plugin that asks for `^1.2.0` does not accept `1.3.0-beta.1`. The page of the release says how to go on all the same.

**Open when this is merged:**

- `branches/12-evolution/support-and-releases.md` still names the weekly `next`, and `branches/11-trust/plugin-safety-and-response.md` says that every version is approved. They get the new words in a change of their own.
- Nothing is built. What publishes nothing can come first: one number, the changelog, the test with packed packages, and the rules for each kind. The first release needs a decision of its own.
- Rules for the branches `release/*`, the two environments, and an account for the machine whose pull requests start the checks. Only the owner can set these up.

**To be tried before we rely on it:** whether npm gives the first version of a package the tag `latest` even if another is named; whether waiting packages keep our tags; whether npm takes two workflows for one package, as one of its pages says, and refuses each on another branch than `main`; and whether taking away the tag `exp-pr1234` works when the pull request is closed.

## What would change our mind

- npm does not take two workflows for one package. Then exp needs an approval, or packages with names of their own.
- Merging back needs a person more often than not. Then repairs go to `main` first.

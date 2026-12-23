# S-084: Work at fixed times

Status: accepted

Decisions used: BEH-03, FND-20, AUT-01, TEN-01 (Agreed); BEH-12 (Recommended)

## Purpose

The rental desk Acme reads the price list of a supplier every morning at six. Nothing in the app sets that off, and nobody notices on the day when it does not happen. Its developer has to rely on it: once, at the right hour, and heard of if it fails.

A **schedule** names a job (S-035), the times at which it is **due**, and the rights with which it runs. A **run** is the job for one such time in one workspace. S-035 says how a job is tried again, and what holds when its server is killed.

The framework needs the same for itself, such as for removing old values. S-084.2 holds for that too.

## Stories

### S-084.1: Say what runs, and when

As an app developer, I can state a schedule with my app, so that nothing outside has to ask it.

Acceptance criteria:

- Given a schedule for every so many minutes or hours, for a time on each day, on named days of the week, or on a day of the month, when I check the app, then it succeeds, and I see the next three times on the clock of its zone
- Given a time that never comes, such as 31 February, an unknown zone or job, two schedules with one name, one without rights, one that is due more often than once a minute, or one for so many minutes or hours that a day cannot be divided by them evenly, such as 5 hours, when I check, then it fails with `job.invalid_schedule`. One run names each mistake and its place
- Given it names no zone, when it is due at six, then that is six o'clock in the zone of the workspace, which is `UTC` until somebody sets another (S-046.4)
- Given it is for every workspace, when it is due, then each has a run of its own, which reads and changes nothing of another one. It can be for the system workspace alone instead, such as for records that all share
- Given the rights that it states, when it runs, then it has these alone, never those of a person. What they do not hold fails with `access.denied`. The history names the schedule
- Given a plugin brings a schedule, when it runs, then it has the role of the plugin (S-035.4). I can see it before I enable the plugin, and can turn it off or give it another time
- Given an owner, any other member, an agent or a token, when they look for a way to change a schedule, then there is none

### S-084.2: Once, and at the right hour

As an app developer, I can rely on one run for each time, so that prices are neither old nor read three times.

Acceptance criteria:

- Given three servers, when it is due, then there is one run in each workspace, also when a server is killed at that moment. It begins within 60 seconds if a worker is free
- Given the clocks go forward over six o'clock, when that day comes, then the run is due as much later as the clocks jump. Given they go back over it, then only the first six o'clock counts. A schedule for every so many minutes or hours counts from midnight in UTC, so this changes nothing for it
- Given a run has not begun, because no server ran, the database was gone or no worker was free, when it is due again, once or many times, then there is still one run, which stands for all these times. It knows the first and the last of them
- Given a run has begun and is not over, also when it waits for another try, when it is due again, then this time is left out: no run ever stands for it, and that can be seen (S-084.3). So a schedule never has more than one run in a workspace that is not over
- Given Acme is read-only, suspended or leaving (S-040), when it is due, then nothing runs there. When Acme is open again, one run stands for all the times that were missed
- Given the same, when something of Acme has reached its end, or the day comes on which Acme is deleted, then the framework does this all the same, as far as S-040 allows it. Its other work at fixed times waits for Acme too
- Given a new schedule, a new workspace, or a plugin that was off, when it begins to count, then only times after that are due. Nothing is made up for
- Given a release changes the time, when both releases run together, then the new time counts for all servers as long as one of the new release runs. When none does any more, because the operator went back, the old one counts again
- Given a schedule for a time of day, when the time, its zone or that of the workspace is changed, once or many times, then there is never a second run for the same date

### S-084.3: Hear of it when it did not happen

As an operator, I hear when a run is missing, so that I know it before the customers do.

Acceptance criteria:

- Given a time is due in a workspace that is open, and no run has begun, whatever the reason, when I ask for the state or my tools read the numbers (S-057), then it counts as waiting work from that time on, also if no server has made a job of it. So the alarm of S-057.3 reports it. It ends when the run begins that stands for this time
- Given a time was left out because a run was not over, when I ask for the same, then it does not count. Given Acme was stopped, then what was missed counts only from the moment when it is open again
- Given the last run of a schedule has failed for good, when I ask for the state, then it names the schedule, the error code, since when, and in how many workspaces. A rule that comes with the framework reports it. Once this run or a later one succeeds, or a release no longer has the schedule, both are gone
- Given a member of Acme with the right to see failed jobs (S-035.3), when they look, then they see for each schedule that runs in Acme when it was last due, when that run began, how it ended, which times were left out and why, and when it is due next. They see nothing of other workspaces
- Given a member without that right, when they ask, then it fails with `access.denied`
- Given a text of a customer or a secret stands in the error of a run, when anybody looks at any of this, then it is not there. Only the code is, as in S-035.3

## Limits

- **60 seconds and once a minute** are starting values. With many workspaces at the same minute, the runs take turns as S-035.5 says, and each counts for the limits of its workspace.
- **A date on which the time or the zone is changed** can stay without a run.
- **The 31st** is due only in months that have one. The last day of a month can be named too.
- **When a release removes a schedule,** nothing is due any more. A run that waits already is done, or fails as S-035.3 says.
- **A run can be done twice** like every job, when its server is killed. Its code has to be safe to repeat (S-035.2).
- **The clock of the database counts,** so a server with a wrong clock changes nothing.
- **When the rules of a zone change,** the next time follows the rules that the running release knows.
- **While no server runs,** the app tells nobody. The operator needs a tool that asks it from outside.
- **After a return from a backup,** a missed run is part of what waits for a decision (S-074.2). Times after that are due as always.
- **What a schedule gives to its job** is the same each time and stands in the app's files, so a secret has no place there (S-012).

## Both databases

The same runs at the same times on both.

## Not included

- Something that is due for one record, such as "remind me on Friday", and rules that members put together.
- Changing a time in the running app, also for one workspace.
- Opening hours and holidays.
- Starting a schedule by hand. A run that failed can be started again (S-035.3).
- An order between two schedules.

# Work waits

The alarm `WorkWaits` says that a job has been due for more than a minute, and nobody has begun it. That has gone on for 5 minutes. People wait for something that a job does, such as a mail or a bill. Nothing is lost: the job stands in the database.

1. **Does the app run?** `fw-dev state` says so, and what it says about `jobs`. If no process runs, start one: it takes the oldest jobs first.
2. **Does any process run jobs?** With `APP__CORE__JOB_PLACES=0`, a process runs none. At least one has to.
3. **Is every place taken?** Look at `fw.job.duration`. If jobs take much longer than usual, something outside of the app is slow. If they are as fast as always, there are too many: raise `APP__CORE__JOB_PLACES`, or start one more process.
4. **Does the database answer?** Look in the log for `job.not_taken`.

It ends by itself as soon as the oldest job has begun.

# Requests fail

The alarm `RequestsFail` says that more than 1 of 100 requests got an answer with 500 or above, for 5 minutes. It is a fault of the app or of what it needs, and not of whoever sent the request.

1. **Which routes?** Look at `http.server.request.duration` with `error.type`, by `http.route`. One route alone: its code, or what it calls. All of them: the database, or the server.
2. **Why?** Each of these requests has a line in the log, with its number and the place in the code. Its `event` says what kind it is:
   - `system.unexpected` or `action.failed`: an error in the code. `error.at` names the file and the line.
   - `system.busy`: too much at once, or the database does not answer. Look at `fw.db.pool.wait` and `fw.db.pool.waiting`. If calls wait, look for slow questions in the lines `request.slow` before you raise `APP__CORE__DATABASE_CONNECTIONS`.
   - `workspace.unavailable`: the database is away.
3. **Did it begin with a new version?** The log has `release` in each line. Go back to the one before.

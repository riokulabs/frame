# S-109: Write my own routes and services

Status: accepted

Decisions used: BEH-01, TEN-01, AUT-01, AUT-02, CON-01, CON-02, CON-03, CON-16, DEV-01, FND-05 (Agreed); CON-07 (Recommended)

## Purpose

Tom writes a backend. Most of it is his own: a page that puts several things together, the message of a payment service, a rule for his customers' prices. Today he can describe data and write actions, and has no place for the rest.

A **route** is a method and an address with a function of the app behind it. A **ready-made route** is one that the framework makes from a collection, or that a plugin brings. A **service** is a function that others use by its name. A **rule** stands around many routes. Each of them gets one object with all that it needs, in which it is settled who asks, for which company, and what they may see. A **company** is a workspace.

The examples are those of S-108: Ana does the invoices at Harbor, Ben works there on projects, Eve belongs to another company.

## Stories

### S-109.1: Answer at an address

As an app developer, I can write a function and give it an address, so that I need no detour for what is special in my app.

Acceptance criteria:

- Given a file of the app with a route, when the app starts, then the route answers, and I named it nowhere else. That holds for an app without a schema file and without a database too
- Given a route says what it takes from the address, behind the `?` and in the body, when a request comes, then its code gets each value checked and with its type. If one is wrong, missing or not stated, it fails with `input.invalid`, which names each and never shows what was sent, and none of the code has run
- Given a route says that it lets other values behind the `?` pass, when some come that it did not state, such as those that a mail program adds to a link, then they are ignored, and its code does not get them
- Given I describe what comes with a check from another library that follows Standard Schema, when a request is wrong, then the failure has the same form. The library's own sentence can repeat what was sent, so it is in the answer only if the route says so
- Given a message with a form that another company decides, when the route says that its body is not checked, then the code gets it as it came. The check names each such route
- Given a body as JSON, a form, a text or bytes, when the route says which, then it gets that, and always the bytes as they came as well. Another kind gives `request.invalid`. One above the limit of the app, or the route's own, gives `request.too_large`
- Given the code gives back a value, when the request ends, then it is sent as JSON with 200, and nothing as 204. It can also give a status, headers, a page, bytes, something that goes on, or another address to go to. A route that changes something gives no bytes and nothing that goes on, because its answer waits until all is saved
- Given a page, when a text is put into it, then the browser shows it as text, also if somebody typed `<script>` there. Only what the code marks as part of the page itself is taken as such. No script runs on any page, unless the route names it
- Given the code refuses with a sentence, when the request ends, then it is `action.refused` with this sentence. If it throws, it is `system.unexpected` with the number of the request and nothing of the error, and in development the window names the place (S-103)
- Given `/invoices/overdue` and `/invoices/:invoice`, when the first is asked for, then the route with the fixed word answers, whichever file stands first
- Given two routes that fit the same request equally well, or an address that belongs to the framework, when I check the app, then it is a problem that names each file
- Given an address that exists with another method, when it is asked for, then it is `request.wrong_method`, which names those that there are

### S-109.2: See only what the caller may see

As a member, I can rely on it that no page shows what is not mine, so that it does not matter who wrote it.

Acceptance criteria:

- Given a route that says nothing about who may call it, when somebody without a sign-in asks, then it fails with `auth.required`, and for somebody of another company with `workspace.not_found`. Its code has not run.
- Given a route with `GET` that says nothing about who may call it, when a member of the company asks, then its code runs. The check and the start name each such route as open to all members
- Given a route with another method that names neither a right nor a change, when I check the app, then it is a problem: it may do something outside of the app, such as giving money back, and nobody said who may
- Given Ana asks, when the code reads records, counts them or follows a link, then it gets what she may see. A hidden record is as one that does not exist
- Given Ben may read no invoices, when the code asks for them or for their number, then it fails with `access.denied`, and never gives an empty list or 0
- Given a field that she may not read, when the code reads the record, then the field is not in it. In development the window names the field and the route
- Given the code of a route, when it reads or changes something, then this is in the company of the request. It has no way to name another one, whatever stands in the request
- Given a route that needs a right or a role of its own, when somebody without it asks, then it fails with `access.denied` before its code runs
- Given a route that acts with a role of its own (S-022) in place of the caller's rights, when I check the app, then it is named with this role

### S-109.3: Change something, whole or not at all

As a member, I can press a button once and trust the answer, so that nothing is half done.

Acceptance criteria:

- Given a route states which collections it changes, when it succeeds, then all its changes are saved together, and the answer goes out after that. If it refuses or fails at any place, none is saved, and no event has left
- Given the same, when I read the history, then one entry has the person and the name of the change. An address can move, and that name stays
- Given a route that changes what it did not state, or that stated nothing, when it runs, then it fails with `action.undeclared`, and nothing is saved
- Given no role allows a route that changes something, when Ana asks, then it fails with `access.denied`, and the check has a warning for a route that nobody may use
- Given a route with `GET`, when I check the app and it states a change, then that is a problem. When its code runs an action all the same, also through a service, a rule or what I added to it, then it fails with `action.undeclared`, and nothing is saved. A click on a link in a mail is enough to ask such an address in Ana's name. The same holds for `HEAD`
- Given a request comes twice with one repeat key, when both are answered, then the work was done once, and both get the first answer, as in S-051
- Given a status, when a route changes it, then this works only through its steps. A route that writes it like another field fails, and nothing is saved
- Given such a route, when I ask for the actions of the app, then it is one of them. It can be run only at its address, with all rules around it. If I open other ways too, such as the command line, then its rights and history are the same there, and the check says which rules do not hold there

### S-109.4: Let in whoever has no account

As an app developer, I can open a route to a customer or to another program, so that they need no account and get no more than this route.

Acceptance criteria:

- Given a route says that anybody may ask, when somebody without an account does, then its code runs. A sign-in that comes along counts for nothing there, unless the next criterion holds
- Given an open route with `GET` says that it wants to know who is signed in, when Ana asks, then its code gets her ID and name as a member of the company of the request, so that a page can greet her. It never gets the ID of her account, which is the same in all companies. For Eve, who is no member there, and where the request names no company, it is as if nobody were signed in. It gives no right: records are read as for everybody else, with the role of the route. If her sign-in has ended or she is suspended, or if a token comes, it is as if nobody were signed in, and no failure. No cache between her and the app may keep the answer
- Given a route with another method, or one with a signature, when it says that too, then the check has a problem
- Given an open route, when the app starts or is checked, then it is named with its file, its role, and whether it wants to know who is signed in, so that none is open unnoticed
- Given an open route names a role, when its code reads or changes something, then it may do what this role may, and nothing else. Without one, it fails with `access.denied`. `core.owner` and a role that does not exist are a problem in the check
- Given a plugin brings an open route, when the app does not name its address in the configuration, then the route is closed, and the check says so
- Given a route that needs a signature, when a message comes without one, with a wrong one, or with one whose time is more than 5 minutes away from now, then all get the same `auth.required`. It is checked on the bytes as they came, before anything else reads them
- Given the secret of a signature changes, when I name the old one beside the new one, then both count until I take the old one away. If none is set, the app does not start
- Given an open route with the company in its address, when that company does not exist, then the answer is the same as when the code looks for a record that is not there: `data.not_found`, or what the route gives in its place. So nobody finds out which companies there are
- Given the company of a message stands in its body, when it is missing or does not exist, then it is `workspace.not_found`, and it is looked at only after the signature was right
- Given a route says how to know a message that is not meant for this app, when such a one comes with a right signature, then the answer says that it worked, nothing is saved, and none of the other code has run. A program that sends everything to one address would otherwise repeat it for days and then stop sending
- Given the route says which value tells messages apart, when one comes twice, also at the same moment, then the work is done once, and both answers say that it worked. If it failed, the next one is tried anew. Two messages with one value count as different if they are for two routes or two companies
- Given a signature, when the time of the message is looked at, then this is one that the signature covers. If the other program signs no time, the route has to say so and to name the value that tells messages apart, and these are never forgotten
- Given an open route without a limit of its own, when one sender asks more than 60 times in a minute, then it fails with `limit.exceeded`. With a right signature there is no such limit
- Given a route **for strangers** changes something, which is one that anybody may call without a signature, when it has no role or no limit of its own, then the app does not start, and the problem says which of the two is missing. A route that needs a signature needs no limit, and none of the lines below is about it
- Given a route for strangers changes something, when a page of another website sends to it, then it fails with `auth.cross_site`, nothing is saved, and the visitor may still ask as often as before. A website that I allow in the settings gets in (S-043.1). So does a request that does not say where it comes from, such as from a program, unless it brings a sign-in
- Given Mia and Leo have no account, when both send something else with the same repeat key, then the second gets `request.key_reused`, saves nothing, and sees nothing of the first. All strangers count as one caller here, other than in S-043.4
- Given a stranger sends a repeat key, when it is not a random one in the form of a UUID of version 4, then it fails with `request.invalid`. So nobody can work out the key of another and get their answer
- Given a stranger sends the same request again with the same key, when it is answered, then the work was done once, and the first answer comes again. That counts for the limit too. If that answer had more than 10,000 characters, it fails with `request.replay_unavailable`
- Given a value has to be unique and is there already, when a stranger sends it, then it fails with `action.refused`, without a name of a field, and never with `data.conflict`. It is still a no, where another value gets a yes, so my code has to give the same answer to both if nobody may learn that
- Given a route for strangers can change or delete records of a collection, by itself, by a step or by an action that it calls, when an ID of such a record is one of its described inputs, then the check and the start warn with the route and the collection. The app starts. If my code finds the record by something else, such as a number, there is no warning
- Given a job has no role of its own, when it follows an event that an open route can cause, with a signature or without one, then the check and the start warn with the job and the route
- Given a plugin brings a route for strangers that changes something, when the app is checked, then it has a problem, also if the app names the address in the configuration

### S-109.5: Change a route that is there

As an app developer, I can add to a ready-made route, replace it or switch it off, so that I write only what is different.

Acceptance criteria:

- Given I add to a route, when it succeeds, then my code gets what the caller would have got, and gives the new answer. It runs with the caller's rights. If the route refuses, my code does not run
- Given what I add fails, when the route changes something, then nothing of the change is saved
- Given I replace a route, when its address is asked for, then mine alone answers, with the checks and rights that mine states
- Given I switch a route off, when it is asked for, then it fails with `request.wrong_method`, which names the methods that the address still has. If it has none, it is an address that does not exist. The description of the app does not have the route
- Given I replace a route or switch it off, when I check the app, then it says that the action behind it can still be run in other ways, by whoever has the right to it. To close it, I take that right away
- Given a route that does not exist, also because a plugin no longer brings it, when I change it, then the check has a problem with my file and the nearest name
- Given two files replace one route, or one adds to a route that another switches off, when I check the app, then it is a problem that names both. Several that only add run in the order of S-109.7
- Given a plugin, when it tries to change a route of the app or of another plugin, then the app does not start

### S-109.6: Write something once and use it everywhere

As an app developer, I can write a service, so that a rule such as the price of a customer stands in one place.

Acceptance criteria:

- Given a service, when a route, an action or another service uses it, then it works with the rights, the company and the open change of whoever uses it. It cannot do more than they can
- Given two requests at the same moment, when both use a service, then neither can see anything of the other through what the framework hands it
- Given a service needs something that is made once, such as a connection to another program, when it is first used, then it is made once for the process, and closed when the app stops. It is made without a person, and gets no records
- Given two services that use each other, when the app starts, then it starts, and I arranged no order
- Given I use a service, when I write its name or a value wrongly, then the editor and the check of types find it before anything runs
- Given two services with one name, when I check the app, then it is a problem that names both files
- Given a test, when it puts another one in the place of a service, then all that uses it gets that one, and no file of the app changes
- Given a service of a plugin, when the app uses it, then this works as with its own. It reaches only those that the plugin offers (S-001)

### S-109.7: Say it once for many routes

As an app developer, I can put a rule around many routes, so that a new one cannot be forgotten.

Acceptance criteria:

- Given a rule for `/internal/*`, when `/internal` or anything below it is asked for, however deep, then the rule runs around it: before, and again when there is an answer or a failure. That holds for ready-made routes and those of plugins, and for each that comes later. What is compared is the address that was asked for, without the prefix of the app and without the part that names a company. So the rule also holds when a route `/:area/list` answers for `/internal/list`. A rule sees the same parts of the address, in the same form, as whatever finds the route. So no other way to write an address, such as `/%69nternal/list`, passes a rule by and still reaches the route. A rule for `GET` holds for `HEAD` too
- Given a rule around a ready-made route, when the action behind it can be run in other ways as well, then the check names these ways, because the rule does not hold there
- Given a rule, when it runs, then the framework has checked before who asks and for which company. A rule can refuse more, and can never let in somebody who was refused
- Given a rule says no, when a request comes, then it is `access.denied` or the rule's own sentence, and the code of the route has not run
- Given several rules fit, when a request comes, then they run from the outside in, and the answer goes back the other way. The order is the one in their file, and files count by their path, so it is the same on every computer. I can ask for the rules of one route and read them in this order
- Given a rule has a limit, when it is reached, then it fails with `limit.exceeded` and says when to come back. It counts for each person or token, and for each sender where nobody is signed in, over all servers together. They compare their counts once a second, so what comes to several of them within that second can pass the limit. In an app without a database, each server counts for itself. Tries of a password are counted as S-033 says, without this second
- Given a rule fails before the route runs, when the request ends, then it is `system.unexpected`, and nothing has changed. If it fails after a change was saved, it is `system.outcome_unknown`, so that nobody takes it for "nothing happened"
- Given a rule fits no route, when I check the app, then there is a warning
- Given a rule for all routes, when somebody signs in or a tool asks whether the app is ready, then it does not run: these addresses belong to the framework

## Limits

- **An address is as I write it,** without anything in front. One setting puts a prefix before all of the app's own. With several companies, the ways to name one are those of the ready-made routes.
- **Which failure comes first:** a signature or who asks, then the company, the rules, the right to the route, what was sent, and then the code. So a stranger never learns what a route expects. In a signed message, what was sent is checked before the company, because the company stands in it. **On a route for strangers that changes something:** the other website, the limit of the route, the company, the rules, what was sent, the repeat key, and then the code. So nobody can ask without end which companies there are.
- **What stays possible on a route for strangers:** many senders together get around each limit. A guest cannot look at their booking later, because nobody knows them. A letter to an address that a stranger typed can reach somebody who never asked.
- **Time:** a route that changes something has the 5 seconds of S-051. Any other has 30 seconds until its answer begins, or as many as it states. An answer that goes on has no limit. It ends when the other side is gone or the app stops.
- **Rights are looked up anew at least once a second** while the code of a route runs or an answer goes on. In between, rights and records are those of one and the same moment. So the code never gets anything that was written after a right had ended (S-042.4), and what somebody loses, it no longer gets 1 second later at the latest.
- **Calls to other servers** are not offered to a route that changes something: it may run again after a collision. A route that states no change can call first, and then run an action, but never one with `GET` or `HEAD`.
- **What the code does by itself,** past the framework, is not undone when a change fails, and no right protects it (FND-05). What belongs after the change becomes an event.
- **The values that a route gives back** are not looked through. If its role may read more than the caller, its author answers for what goes out.
- **Pages of other websites** may use a route as they may a ready-made one, no more.
- **The numbers** 5 minutes, 60 in a minute and 30 seconds are first values. A message with a signed time is remembered for 30 days.

## Both databases

The same routes and answers.

## Not included

- Running the app inside another server, using it in a script without a server, and restarting when a file is saved.
- Events, jobs, live updates, and rules around jobs: they come with work that happens later.
- Rules that a plugin brings. They come from the app alone.
- Own questions in SQL, files, and a cache.
- GraphQL, WebSockets, and several versions of an address at once.
- How the code looks: that is for the RFCs.

## Open questions

None.

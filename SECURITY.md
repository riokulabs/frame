# Security

## You found something

Please do not write any details into an issue, a pull request or a comment: everybody can read them.

1. Open the [Security tab](https://github.com/riokulabs/frame/security). If it shows **Report a vulnerability**, use that. Only the maintainers can read what you send.
2. If that button is not there, send [this short form](https://github.com/riokulabs/frame/issues/new?template=security.yml). It says only that you found a security problem, and has no field for details. We then agree with you on a private way.

What helps us most: the version or commit, the shortest way to see the problem, and what somebody could do with it.

## What happens then

We tell you whether we see the same, and what we do about it. Please give us the time to repair it before you write about it in public. If you like, we name you when it is made public.

The project is young and small, so we promise no number of days.

## Which versions

There is no release yet, and nobody should run an app for real people with this framework. Problems are repaired on `main`.

## What counts

| A security problem of the framework                        | Not one                                                                  |
| ---------------------------------------------------------- | ------------------------------------------------------------------------ |
| Somebody sees or changes what their role does not allow    | A role that allows more than its author wanted                           |
| One workspace learns anything about another one            | The code of an app that hands out what it read itself                    |
| Getting in without a sign-in, or staying in after it ended | What a plugin does that somebody installed: plugins are trusted code     |
| A password, key or token in an answer, a log or an error   | Anything that needs the password of the database or access to the server |
| One request that makes the app stop answering others       | An app in development that you opened to a network yourself              |

You are not sure? Then tell us in the private way.

# Contributing

Thank you for wanting to help. This page says what helps today and how to do it.

## Code has to wait

**The project has no license yet.** So you may read the code but not use it, and we cannot accept code from outside. This will change with the license, and this page will say so.

Until then, these help a lot:

- **[A bug](https://github.com/riokulabs/frame/issues/new?template=bug.yml)** with the shortest way to see it
- **[A feature](https://github.com/riokulabs/frame/issues/new?template=feature.yml)** that you miss, with the code that you would like to write
- **[A measurement](https://github.com/riokulabs/frame/issues/new?template=performance.yml)** that somebody else can repeat
- **[A page](https://github.com/riokulabs/frame/issues/new?template=docs.yml)** that is wrong, unclear or missing

Found a security problem? Please read [SECURITY.md](./SECURITY.md) first.

## A bug that can be repaired

The one thing that decides how fast a bug is repaired is whether we can see it too. A good example:

1. Begins with an empty app, or with a guide that somebody can follow.
2. Has only what is needed. Take things away until it works, and put the last one back.
3. Says what you ran, what you saw, and what you expected.

Often you find the cause yourself on the way. Please send it all the same.

## What happens to an issue

Somebody reads it and gives it labels. If something is missing, we ask you. If we decide against it, we say why. Many things wait for others that have to come first, so an open issue is not a forgotten one.

You see that somebody has the same problem? A thumbs up on the first message helps more than a comment that says "me too". A second way to see it is always worth a comment.

## Working on the code

This is for the maintainers today, and for everybody once there is a license.

You need git and the version of Node.js that `.node-version` names.

```sh
git clone https://github.com/riokulabs/frame.git
cd frame
npx --yes pnpm@12.29.0 install
node --run build
node --run test
```

The [README](./README.md) lists all commands. [CLAUDE.md](./CLAUDE.md) has the rules for the code, for people as for tools: where a file goes, what may import what, and how tests are written.

- **Begin with an issue.** For anything larger than a correction, agree there on what should come out.
- **One thing in each pull request.** Two small ones are read sooner than one large one.
- **A test that fails without your change.** For a bug, write it first. [What we test, and how much](./docs/branches/13-developer-experience/what-we-test.md) says the rest.
- **The title** looks like `fix(http): close the connection after an error`, with at most 72 characters. It becomes the commit on `main`.
- **A breaking change** has a `!` before the colon, and a line in the text that says what breaks and what to do.
- **Run what you changed** before you send it. GitHub runs all checks and says for each problem how to repair it.

You may use tools that write code. You answer for every line all the same: know what it does, and test it yourself.

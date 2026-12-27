# What we test, and how much

A test is worth having if it fails when something that people rely on breaks, and only then. Each one also costs time, so we want enough tests, not many.

## What gets a test

- **Every rule, every refusal and every fixed bug: one test each.** None is too few, and a second one for the same thing is too many.
- **What somebody outside the code can see:** a result, an error, a saved record. If a test breaks when code is only rearranged, it tests the wrong thing.
- **Trouble from outside,** such as a slow database or a caller who goes away.

**More than one test for a rule** is right for access rights, keeping workspaces apart, money, migrations, and whatever must never happen. There, try hostile and generated input too, and take nothing out to save time.

## What gets none

- What the types already refuse. Only that a public type refuses it can be worth a test of types.
- Code that only passes something on.
- The exact words of a message, unless the words are the feature.
- What a test at a lower level already shows.

## At which level

Take the lowest level that can show it.

| What you changed                                                                                      | Test                                                        | File                                         |
| ----------------------------------------------------------------------------------------------------- | ----------------------------------------------------------- | -------------------------------------------- |
| A calculation, a check of input, a text, an order of steps                                            | The function or the package, without a database             | `.test.ts`                                   |
| Something that the database decides: a lock, a transaction, a limit, SQL that differs between the two | On a real PostgreSQL and a real MariaDB                     | `.db-test.ts`                                |
| What a public type allows or refuses                                                                  | A test of types: the compiler checks it                     | `.types.test.ts`                             |
| How a whole process ends, such as after a signal                                                      | In a container of its own, or it would end the test run too | `.container.ts`, in `tests/`                 |
| How parts are connected                                                                               | One test above them, which shows that the call arrives      | `.test.ts`, or `.db-test.ts` if it needs one |

**Do you need a database?** Ask who would make the mistake. If it can only be in our code, you don't. If the server's own behavior decides whether the result is right, you do.

The one test above is no duplicate: no test below can show that the parts are connected. But it does not go through the special cases again.

## How it is written

- One condition for each test, no branches, and nothing that the reader does not need.
- The expected result is written out in full.
- No waiting for a fixed time. Ask again until it is so, and give up after a limit.
- A test that sometimes fails for no reason is repaired at once. People soon stop believing the others too.

## An example

A problem is printed with the places where it was found. If there is none, that line is left out.

**Good:** [this test](https://github.com/riokulabs/frame/blob/1fdbd23b/packages/core/kernel/test/in-words.test.ts#L27) stands beside the function that prints. It says one thing and needs no app. `placeOf` gives the printed place.

```ts
test("a problem without a place has no line for it", () => {
  assert.equal(placeOf(), undefined);
  assert.equal(placeOf({}), undefined);
});
```

**Bad:** [this one](https://github.com/riokulabs/frame/blob/1fdbd23b/packages/core/kernel/test/run/ended-from-outside.test.ts#L60) stands with the tests for a process that was ended from outside, and prints such a problem.

```ts
test("prints a problem that has no place without a line for it", () => {
  assert.equal(
    inWords(byNobody),
    `error app.uncaught_error
  Something ended the process. Any code in it can have done that.
  Fix: look for process.exit() in the app and in every plugin, and take it out.
`,
  );
});
```

It shows nothing new, and it also fails when somebody improves the sentence.

**To know that a test is a duplicate,** break the rule in the code, run `node --run build`, and then run both. The tests use the built packages, so without the build they notice nothing. If the one that stays fails, the other can go. Here, both failed. If you are not sure, keep it. Afterwards, put the code back and build again.

## How much

Usually 3 to 8 tests for one change. These are signs of too much. None of them stops a pull request: take it out, or say there in one sentence why it stays.

- More than 8 new tests, or more new lines of tests than of code. This does not count where a rule may have more than one test.
- A new test with a database, though nothing about the database changed.
- A fixed wait, a branch in a test, or two tests with one name in a file.
- A test that takes over 1 second without a database, or over 5 with one.

We have no target for coverage. It says that a line ran, not that a test would notice a mistake in it.

## A limit that only falls

There are more lines of tests here than lines of the product, and each change used to add more. So `node --run check` counts both, and the test files that need a database. More than [`limits.json`](../../../scripts/check/test-size/limits.json) allows is refused, with the number of lines that have to go. The numbers in it can only be lowered, until there is one line of tests for each line of the product. If your change takes tests out, leave them as they are: pull requests that change the same two numbers would hold each other up. Somebody lowers them now and then in one of its own, and the check says to what. A little room stays, about 300 lines and 3 files, so that the test of an urgent repair can come at once.

## Where this comes from

- [The Practical Test Pyramid](https://martinfowler.com/articles/practical-test-pyramid.html) by Ham Vocke: many small tests, few large ones, and nothing tested twice
- [Software Engineering at Google, chapter 11](https://abseil.io/resources/swe-book/html/ch11.html): what a test costs, and why one that fails by accident does harm. Its very rough mix is 80% narrow tests, 15% of parts together and 5% of the whole system. We take that as a direction, not as a target

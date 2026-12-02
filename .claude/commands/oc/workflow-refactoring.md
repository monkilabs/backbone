---
description: "Workflow: Refactoring"
---

<!-- ⚠️ This file is managed by OpenCastle. Edits will be overwritten on update. Customize in the .opencastle/ directory instead. -->

# Workflow: Refactoring

For improving code without changing what it does.

1. **Scope and baseline** (Team Lead). Every file and module in scope; the current behaviour (test output, API responses, screenshots for UI); the test count, coverage, lint and bundle size, run now.
2. **Close the coverage gap** (Testing Expert). Tests for the existing behaviour of everything in scope, written *before* the refactor, all passing.
3. **Refactor** (the specialist for the area). Inside the scoped files only; public interfaces and behaviour unchanged; lint and type-check after each significant step; one concern per commit.
4. **Verify** (Team Lead and Testing Expert). The full test suite, lint and build; the metrics against the baseline; a UI refactor checked in the browser at every breakpoint; nothing that depends on the code broken.
5. **Panel** — over 10 files, a shared library's interface, or auth and security code: **panel-majority-vote**, asking "Does this refactoring keep all existing behaviour?"

## Delivery

#### Steps

1. **Commit** to the feature branch, with the tracker issue ID in the messages when there is one.
2. **Push** it: `git push -u origin <branch>`.
3. **Open one draft pull request** at the first push, with the body written to a file first so the shell cannot mangle it. If the task already has one, push to its branch instead:
   ```bash
   GH_PAGER=cat gh pr create --draft --base main --title "<title>" --body-file /tmp/pr-body.md
   ```
4. **Mark it ready** (`gh pr ready <n>`) once every part is in and the tests, lint and build pass locally. CI runs from then on.
5. **Do NOT merge** — a person reviews and merges it.
6. **Link it** from the tracker issue, when there is one.

Whoever coordinates the work owns delivery: the Team Lead creates the branch before delegating, sub-agents commit to that branch, and only the Team Lead pushes, opens the one draft pull request and marks it ready. A sub-agent never opens a pull request (**git-workflow**).

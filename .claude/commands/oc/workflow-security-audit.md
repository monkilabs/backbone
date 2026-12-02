---
description: "Workflow: Security Audit"
---

<!-- ⚠️ This file is managed by OpenCastle. Edits will be overwritten on update. Customize in the .opencastle/ directory instead. -->

# Workflow: Security Audit

For a security review of the whole application or one area of it, and fixing what it finds. The rules it checks against: **security-hardening**, and the skills of the stack's database and framework.

1. **Scope** (Team Lead). The whole application or one area; the known issues; the auth flow; every endpoint and server action.
2. **Automated checks** (Security Expert). Lint with security rules, a secret scan (**validation-gates**), the dependency audit, the security headers and CSP of a running build, access control enabled on every table, and every place that renders raw HTML.
3. **Manual review** (Security Expert). Authentication and sessions; authorization and route protection; access policies; input validation on every endpoint; CSRF; rate limiting; error responses; OAuth callbacks, state and PKCE; headers; cookie flags. Each finding rated Critical, High, Medium or Low.
4. **Panel** — **panel-majority-vote** on the findings and the files they name, asking "Are there unmitigated vulnerabilities in this code?"
5. **Fix** (Security Expert, or the Developer for application code). Critical and High first; an issue in the tracker for each Medium or Low left for later; the panel again if it blocked. A risk accepted on purpose goes in `.opencastle/KNOWN-ISSUES.md`.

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

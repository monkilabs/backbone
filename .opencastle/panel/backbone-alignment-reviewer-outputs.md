# Panel: backbone-alignment — raw reviewer outputs

- Run root: /Users/filip/repos/MonkiLabs/backbone
- Panel key: backbone-alignment
- Question: Is the tinybear-template-alignment branch (PR #10, 10 commits + guard fix) safe to merge — plan phases 0–6 correctly implemented, generated monkilabs-preset output sound, CLI code/test quality acceptable?
- Artifacts: feat/tinybear-template-alignment vs origin/main; docs/tinybear-template-alignment-plan.md; templates/; src/cli/; .github/workflows/; supplementary: reevo feat/backbone-template-alignment
- Reviewers: 3 × claude-fable-5 (isolated, identical prompts)
- Date: 2026-06-12

---
## Reviewer 1

VERDICT: PASS

MUST-FIX:
- Version regression breaks the npm release pipeline. The branch reverts package.json from 0.6.0 (released 9 Apr, live on npm) back to 0.5.0 (phase-0 commit, included in merged PR #10). On the next push to main, publish.yml bumps minor → 0.6.0, finds it already published → skips publish, then tags v0.6.0 → collision → workflow fails. The alignment work never ships to npm. Fix: restore "version": "0.6.0" on main so the next bump produces 0.7.0. The defect is already on origin/main via the merged PR; the remaining unmerged commit (246250c, sync-env-local no-clobber guard) is sound.

SHOULD-FIX:
- Every scaffold emits an empty templates/ directory (EMPTY_STUBS in src/cli/generators/nx.ts still lists 'templates' though phase 0 deleted its content).
- scaffold-smoke verifies install/lint/test/build but not the e2e target nor the phase-1 acceptance criterion (banned next/link import in packages/features failing lint).

QUESTIONS:
- PR #10 already merged (fef05c0); did the post-merge publish.yml run fail as predicted? (Check Actions.)
- CSP-nonce proxy from upstream consciously dropped (SYNC-MANIFEST note) while plan §Phase 4.4 said "sync it" — is the reduced security baseline ratified scope?

TEST IDEAS:
- Smoke step injecting next/link into packages/features asserting lint fails (verified manually).
- CI guard comparing package.json version vs npm view (fail if local ≤ published).
- Run web-e2e:e2e (ci config) in the monkilabs-full smoke job.
- Unit tests for check-template-drift --update and SYNC-MANIFEST template-path existence.
- Ratchet drop-path assertion after baseline bootstrap.

CONFIDENCE: high

(Verified: 354/354 backbone tests, tsc clean; full preset scaffold install/lint/test/real prod build green; boundary ban verified; ratchet bootstrap verified; workflows, env.d, mcp scoping, manifest + drift script inspected; no tinybear leakage.)
---
## Reviewer 2

VERDICT: PASS

MUST-FIX: none

SHOULD-FIX:
- Backbone's own README.md stale vs implemented work (pre-alignment structure tree, "richer CI pipeline is planned" though it ships, dangling reference to plan doc not in npm files list) — contradicts Phase 0.7.
- Bare --yes doesn't match documented semantics: provided.preset only set by explicit --preset, so --yes scaffolds CI/quality but silently skips the shared-library architecture (verified; output coherent but materially different, not in smoke matrix). Set preset under --yes or document + add to matrix.
- À-la-carte deploy.yml still uses `if: ${{ secrets.NETLIFY_AUTH_TOKEN != '' }}` — plan §7 flagged exactly this, left unverified in the legacy path.
- versions.ts centralizes only 9 multi-site versions, not "all package.json templates" as plan §6.2 states — scope note in plan would fix the overstatement.

QUESTIONS:
- Generated ci.yml baseline auto-commit pushes via GITHUB_TOKEN on github.head_ref — fails on fork PRs; is internal-only the assumed model?
- Plan Phase 1.5 says "react-router v6 pairing" but scaffold ships RR5 + Ionic 8 (the actually-compatible stock pair, consistent with renovate hold + SYNC-MANIFEST note). Correct the plan text?
- Merge decision: PR #10 already merged (fef05c0, released v0.6.0); only 246250c remains — reviewed, safe.

TEST IDEAS:
- Add a --yes-only configuration to the smoke matrix.
- Smoke-test e2e targets once (nx e2e web-e2e --configuration=ci against the built app).
- Negative-lint smoke (banned import must fail).
- Unit test pinning resolveNonInteractiveOptions preset semantics under --yes.
- Ratchet regression test (coverage drop ⇒ non-zero exit).

CONFIDENCE: high

(Verified: 354/354 + tsc; scaffolded preset, lean, turbo-astro, bare --yes; preset scaffold full gates green; boundary ban verified; ratchet bootstrap verified; secret scan clean; src/cli/templates removed.)
---
## Reviewer 3

VERDICT: PASS

MUST-FIX: none

SHOULD-FIX:
- Empty templates/ directory in scaffolded output (EMPTY_STUBS leftover) — disappears on first git commit, pure confusion.
- Dead file in generated mobile app: apps/mobile/src/app/page.tsx (ionic-generator leftover; overlay routes via src/pages/Home.tsx).
- scaffold-smoke.yml triggers on both push (branches-ignore main) and pull_request → every PR branch push runs the 3-leg matrix twice (different concurrency groups).
- "prepare" script prints `fatal: not in a git directory` on first npm install before git init — guard or redirect stderr.

QUESTIONS:
- Only 246250c is actually unmerged (PR #10 merged as fef05c0) — is the merge subject just the trailing fix?
- Mobile uses RR5 API with stock Ionic 8 vs plan's "react-router v6 pairing" — divergence documented in SYNC-MANIFEST; plan text never corrected. Intentional?
- coverage-baseline.json seeded {} ⇒ first CI run auto-commits per project. Acceptable bootstrap?

TEST IDEAS:
- Smoke leg running nx run web-e2e:e2e --configuration=ci against the production build.
- Negative-lint smoke (banned import in features must fail lint).
- Test that --preset monkilabs --mobile none output contains no Ionic/Capacitor/react-router deps (delete-list pruning will drift).
- Drift-tooling self-test against a fixture repo (weekly workflow is a no-op until token set).
- Ratchet drop-path test (>TOLERANCE_PP failure branch never exercised).

CONFIDENCE: high

(Verified: 354/354 + build; preset scaffold full gates green incl. Next prod build; boundary ban verified by injection; ratchet 0→100 baseline write; à-la-carte turbo-astro scaffolds; release-gated prod with ancestry check; no tinybear leakage; clobber guard correct.)

# Panel backbone-alignment — Verdict: PASS (3/0)

3 isolated reviewers (claude-fable-5, identical prompts), all PASS, all high confidence. Each independently scaffolded the monkilabs preset, ran the full gates (backbone 354/354 unit tests; generated repo install/lint/test/build green incl. a real Next 16 production build), and verified the module-boundary ban by fault injection.

## Highlights

**MUST-FIX (1):**
- Version regression `0.6.0 → 0.5.0` on main via the merged PR breaks publish.yml (bump→0.6.0→already on npm→skip→tag collision). (1/3 reviewers — confirmed: publish run 27411707994 on the merge commit FAILED.) Fix: set version 0.6.0 so the next main push releases 0.7.0.

**SHOULD-FIX (deduplicated):**
- Empty `templates/` dir in every scaffold — drop from EMPTY_STUBS (2/3)
- Smoke matrix never executes e2e targets nor the negative-lint boundary check (1/3 SHOULD; echoed in TEST IDEAS by 3/3)
- Backbone README stale vs shipped work; plan-doc link dangling in npm package (1/3)
- Bare `--yes` skips the shared-lib architecture, contradicting its documented semantics (1/3)
- Legacy deploy.yml still uses `secrets.*` in step `if:` — plan §7 flagged it (1/3)
- Dead `apps/mobile/src/app/page.tsx` in generated mobile app (1/3)
- scaffold-smoke double-runs on push+PR (1/3)
- `prepare` script prints `fatal:` before git init (1/3)
- versions.ts scope narrower than plan §6.2 wording (1/3)

**Recurring QUESTIONS:** RR5-vs-plan-text "react-router v6 pairing" divergence (2/3 — plan text should be corrected); PR #10 already merged mid-review, leaving only the clobber-guard commit unmerged (3/3 noted; all judged it safe).

## Evidence

- Raw outputs: .opencastle/panel/backbone-alignment-reviewer-outputs.md
- Summary: .opencastle/panel/backbone-alignment-summary.json

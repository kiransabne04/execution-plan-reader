# Playwright: known pre-existing failures

Recorded 2026-12-20 during the Episode 36 release check. Every failure below
reproduces on `main` at `e62afda`, before any Episode 36 change. None is
skipped or weakened here: each needs its own fix, listed under "Proposed
fix". The repo has no CI workflow, so these fail only on local
`npm run test:e2e` runs.

How the evidence was collected: a detached worktree of `main`, Playwright
on its own port, `--workers=1 --repeat-each=3` for the deterministic three,
`--workers=6 --repeat-each=15` for the walkthrough.

## 1. `plan-shell.spec.ts:187` — app bar overflows at 800px (deterministic)

- **On main:** fails 3/3. `expect(overflowing).toBe(false)`, received `true`.
- **Measured** (multi-way-join plan, shell constrained to 800px):
  `scrollWidth 823` vs `clientWidth 798`, 25px overflow. The "Professional
  help" header link is 137px of it.
- **Cause:** the link was added on 2026-11-06 (`dcdbba1`, `7538b1e`). The
  test was last changed on 2026-09-06 (`a6d2948`), and its own comment
  already notes an unrelated 620–750px gap from buttons that don't shrink.
- **Episode 36 effect:** none. Same measurement on the Episode 36 branch:
  823 vs 798. The new "by WalStack Labs" byline hides below 1180px once a
  plan is loaded.
- **Proposed fix:** let the header help link drop to an icon (or "Help")
  below ~860px. A product change, not a test change.

## 2. `visual-regression.spec.ts:35` — detail panel screenshot (deterministic)

- **On main:** fails 3/3. "Expected an image 333px by 1196px, received
  333px by 925px."
- **Cause:** the baseline was last updated on 2026-09-06 (`1cd459f`). On
  2026-09-11, `b68141d` and `fe035da` put the operator education text behind
  "Read more", which makes the panel shorter. The baseline still shows the
  fully expanded text.
- **Episode 36 effect:** none (this panel's content is unchanged).
- **Proposed fix:** review the current rendering and re-baseline with
  `--update-snapshots` for this test only, as a separate change.

## 3. `mobile-breakpoints.spec.ts:30` — second paste on mobile (deterministic)

- **On main:** fails 3/3. `locator.fill: Test timeout of 30000ms exceeded`,
  waiting for `getByTestId('paste-textarea')`.
- **Cause:** after the first analysis below 860px, Plan Input collapses to
  a one-line "Plan input — Expand" disclosure bar (page snapshot at the
  failure shows `button "Plan input Expand"`, no textarea). The collapse
  was added on 2026-09-05 (`99247ac`, spec §2b "input rail collapses into a
  one-line disclosure bar"). The test was written on 2026-08-29
  (`df91d72`) and still fills the textarea directly.
- **Episode 36 effect:** none.
- **Proposed fix:** in the test, open the disclosure bar (or press "New
  plan") before the second paste. The product behaviour is intended.

## 4. `walkthrough.spec.ts` — focus race (intermittent)

- **On main** (`--workers=6 --repeat-each=15`, 45 runs):
  - `:81` "Escape exits the walkthrough…": **3 failed / 12 passed**,
    `toBeHidden()` received `visible`.
  - `:34` "walks … start to finish": 15/15 failed, which is its
    `test.fail()` expectation. It reports as a failure only on the runs
    where the race happens to resolve the other way.
  - `:96`: 15/15 passed.
- **Cause:** documented in the spec's own header comment since Story 6.3.
  Each walkthrough step syncs the detail panel to that step's node
  (Story 20.6). `DetailPanel`'s `closeButtonRef.focus()` effect and
  `WalkthroughOverlay`'s `headingRef.focus()` effect fire on the same step
  change. Whichever runs last takes keyboard focus. When the panel wins,
  focus leaves the modal overlay, and the overlay's own `onKeyDown` (bound
  to its subtree, not the document) never sees Escape or the arrow keys.
  Under parallel load the order varies, hence the flakiness.
- **User impact:** a keyboard user may find Escape or the arrow keys do
  nothing during the walkthrough. That is a real accessibility bug, not
  only a test problem.
- **Episode 36 effect:** none (no walkthrough, detail-panel focus or
  overlay code changed).
- **Proposed fix (own story):** don't move focus into the detail panel when
  the walkthrough opens it, and keep focus trapped in the overlay while it
  is open. Then drop `test.fail()` from `:34`.

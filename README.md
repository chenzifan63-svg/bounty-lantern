# Bounty Lantern · 赏金巡查助手

An unattended, read-only agent for small teams following Make.fun skill contests. The board, requirements, leaderboard and posted result can report different things. Lantern checks them independently, writes a short linked answer, and retains the last verified snapshot even if the next page fails.

## Run it

Requires Node.js 22 or newer. No dependencies, account, key, wallet, or notification setup.

```sh
npm test
npm run demo
node src/scout.mjs --config config.example.json --out out
node src/scout.mjs --config config.example.json --watch --interval 900 --out out
```

Use the first two commands for a predictable offline replay. `npm run demo -- --watch --interval 1 --runs 3` simulates a complete scan, a failed second page, then a complete scan in which a previously eligible listing is absent. It uses the same HTTP adapter and report pipeline, never contacts Make.fun and has a visible synthetic label. The next commands scan real public data. If your Node installation needs an environment proxy, use Node 24 and your usual proxy environment. Read `out/latest.md`, `out/snapshot.json`, and the per-run `trace-*.ndjson`. Console events provide live monitoring. See [a real public run trace](traces/makefun-live-20261128.ndjson) and [its generated report](traces/makefun-live-20261128.md).

Copy the config to set `language` to `en` or `zh`. Add up to four `{"slug":"contest-slug","id":"exact-public-submission-uuid"}` entries to `watch`; use public IDs only. `nativeLogs` defaults to false. Set it true only if you have checked that you can supply the required genuine build records. Run one instance per output folder; use an empty folder to reset state, and never mix replay and real output. Ctrl+C or SIGTERM stops future work and aborts pending calls, releases the output lock, and does not replace the complete snapshot with a cancelled scan. After a hard kill, use a clean output directory or remove the lock only after verifying no process owns it.

Optional: if you already run an Ollama-compatible model on `127.0.0.1:11434`, pass `--model YOUR_INSTALLED_MODEL` to add one bounded advisory pick from verified opportunities. The stock run and replay need no model provider. The advisory model does not receive page prose, cannot call tools, cannot set eligibility and cannot change the verified report. Failure leaves the verified report intact.

## What it verifies

- Paginates the live board; prioritizes free, ordinary software, design and game projects with time remaining. Checks the structured requirements and the public brief, and excludes paid or unsuitable work. This is a conservative shortlist, not a comprehensive eligibility opinion.
- Flags verified eligibility changes such as a new entry fee. On a complete scan, an absent previously eligible bounty is reported as no longer listed among open bounties, without guessing why. A partial scan does not infer removal.
- Separates the practice and scored boards, matches the selected submission by ID and checks visibility, holds and finalization. A recognized posted settlement document can override the phase display; an advertised cash ladder is not an award. Whether an account can claim is out of scope.
- Labels partial coverage explicitly, keeps a last-complete snapshot and emits structured local trace events. Per-run budgets can cause partial results. The newest report and snapshot are each atomic files, not a multi-file transaction.

Public sources: [Make.fun developers](https://make.fun/developers), [terms and fees](https://make.fun/terms), [known no-payout example](https://make.fun/bounty/elevator-dispatch-01-run-20261126). Source-specific integration; unexpected schema changes fail closed rather than providing a definite conclusion.

## Evidence for reviewers

- [Reviewed live run](traces/makefun-reviewed-20261128.md) and [machine-readable trace](traces/makefun-reviewed-20261128.ndjson).
- [Before/after release review](tests/RELEASE-REVIEW.md): the board publication date alone is not proof that a bounty is accepting submissions.
- [Official Trap Pack results](tests/AGENTWARE-PACK-RESULTS.md): input-boundary coverage and explicit scope limits, not a claim of 20 general scenario passes.

### Updated demonstration: actionable next checks

- [28-second demo](https://raw.githubusercontent.com/chenzifan63-svg/bounty-lantern/main/Bounty-Lantern-demo-v2.mp4): real public-board scan, no keyboard input between trigger and report. The recording condenses console lines for readability.
- [Report from that live run](traces/makefun-next-steps-20261128.md) and [its machine-readable trace](traces/makefun-next-steps-20261128.ndjson).
- The new report gives a safe next step for missing fee or opening evidence, build-record requirements, and practice/final/settlement status. One example per distinct blocker keeps it short. Selection rules and permissions are unchanged.
- Same-input replay preserved the previous verified snapshot byte for byte; 17 normal tests passed. The [official pack replay](tests/AGENTWARE-PACK-RESULTS.md) produced the same sanitized trace.

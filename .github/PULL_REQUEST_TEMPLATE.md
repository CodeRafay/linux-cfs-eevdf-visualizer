## What and why

## Checklist
- [ ] `pnpm lint && pnpm typecheck && pnpm test && pnpm build` pass
- [ ] Tests added or updated for the change
- [ ] Engine changed? `results/` regenerated (`pnpm --filter @linux-cfs-eevdf-visualizer/bench bench`) and the diff reviewed
- [ ] New kernel facts cite a tag and `file:line` in docs/SCHEDULERS.md
- [ ] No numbers in docs or UI that don't come from a script in the repo

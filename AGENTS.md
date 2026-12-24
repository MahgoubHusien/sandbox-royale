# Sandbox Royale development

- During implementation, commit each small, coherent change locally once its relevant checks pass. Pair new behavior with its regression tests. Separate unrelated fixes, refactors and documentation. Use short imperative subjects with feat, fix, test, docs, refactor or chore prefixes.
- Inspect git status and the diff before editing. Stage only intended files or hunks. Review git diff --cached and run git diff --cached --check. Preserve other people's work. Never commit credentials, private manifests, node_modules or raw run folders.
- For Phase 0 run npm test and, for orchestration changes, npm run local. Treat local and mock results separately from cloud evidence. Do not consume credits or make external changes without the user's authorization for that scope.
- Use a topic branch for each subsequent feature. Keep related small commits together in a PR when publishing is authorized. Do not rewrite shared history or merge without authorization. Report commit hashes, checks and outstanding risks.
- Run python3 privacy.py after staging and before release. Review flagged content privately. Inspect screenshots, logs and public artifacts separately. Keep the repository private until the owner explicitly approves publication.

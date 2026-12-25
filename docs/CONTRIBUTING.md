# Contributing

Thanks for improving Heliumyncer.

## Before you start

- Open an issue for bugs/feature ideas; small fixes can go straight to a PR.
- One change per PR; keep diffs focused and avoid unrelated formatting churn.
- Do not commit secrets, personal data, `extension-key.pem`, local `.env` files, or machine-specific paths.
- Never include real server domains/IPs in code or docs — use `heliumyncer.example.com` / `192.168.1.10` style examples.

## Development

```bash
go test ./...
go vet ./...
node extension/tests/crypto.test.mjs
node extension/tests/bookmarks.test.mjs
node extension/tests/pq-crosscheck.mjs
```

See [DEVELOPMENT.md](DEVELOPMENT.md) for server-integration tests, native helper manual testing, the API summary and rebuilding `extension/lib/pq.js`.

## Code style

- **Go:** `gofmt`; standard library first; keep DB access through GORM models in `internal/server/models.go`; pure-Go/CGO-free builds (server + helper).
- **Extension JS:** vanilla ES modules, no build step except the vendored PQ bundle; match the existing style in `extension/lib/`.
- **UI text:** every visible string must exist in both `en` and `tr` in `extension/lib/i18n.js` (same keys and `{placeholders}`); English strings must not contain Turkish characters/words. The `/install` page keeps its own EN/TR dictionaries.
- **Crypto / protocol:** do not change wire formats, key derivation, collection names or storage keys without updating `docs/PROTOCOL.md`, the server tests and the cross-language PQ tests (`internal/server/pq.go`, `extension/tests/pq-crosscheck.mjs`).
- **Native helper protocol:** update `docs/HELPER.md` if you add/change actions, paths or validation; keep `extension/lib/native.js` in sync.
- **Docs:** keep README short; detailed behavior belongs under `docs/`. Bump version references together (see checklist in DEVELOPMENT.md).

## Commits & PRs

- Short imperative commit messages with a scope (`server: ...`, `extension: ...`, `helper: ...`, `docs: ...`).
- Describe how you tested the change in the PR (commands + results).
- By contributing, you agree that your contribution is released under **WTFPL v2** (see [LICENSE](../LICENSE)).

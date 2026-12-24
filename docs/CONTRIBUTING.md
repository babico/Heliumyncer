# Contributing

Thanks for wanting to improve Heliumyncer.

## Before you start

- Open an issue for bugs/feature ideas; small fixes can go straight to a PR.
- One change per PR; keep diffs focused and avoid unrelated formatting churn.
- Do not commit secrets, personal data, server keys (`extension-key.pem`), or local `.env` files.

## Development

```bash
go test ./...
go vet ./...
node extension/tests/crypto.test.mjs
node extension/tests/bookmarks.test.mjs
node extension/tests/pq-crosscheck.mjs
```

See [DEVELOPMENT.md](DEVELOPMENT.md) for integration tests, API summary and rebuilding the vendored `extension/lib/pq.js` bundle.

## Code style

- **Go:** `gofmt`, standard library first; keep SQLite access through GORM models in `internal/server/models.go`.
- **Extension JS:** vanilla ES modules, no build step (except the vendored PQ bundle); match the existing style in `extension/lib/`.
- **Crypto:** do not change wire formats or key derivation without updating `docs/PROTOCOL.md` and the cross-language PQ tests (`extension/tests/pq-crosscheck.mjs`, `internal/server/pq.go`).

## Commits & PRs

- Keep commit messages short and imperative (`server: ...`, `extension: ...`, `docs: ...`).
- Describe how you tested the change in the PR.
- By contributing, you agree your contribution is released under **WTFPL v2** (see [LICENSE](../LICENSE)).

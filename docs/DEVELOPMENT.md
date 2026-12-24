# Development & tests

```bash
# Go server tests (auth, invite, sync, watch, snapshot, inbox, PQ, CRX)
go test ./...

# JS crypto tests (PBKDF2/HKDF, ADK wrap, AES-GCM, hybrid PQ)
node extension/tests/crypto.test.mjs
node extension/tests/bookmarks.test.mjs

# Go ↔ JS PQ envelope compatibility (ML-KEM-768 seed derivation + X25519 + HKDF + AES-GCM)
node extension/tests/pq-crosscheck.mjs

# JS crypto/API ↔ real Go server integration
go run ./cmd/helium-syncer serve --addr 127.0.0.1:8899 --data /tmp/hs-it --registration open &
node extension/tests/server-integration.mjs http://127.0.0.1:8899
```

`extension/lib/pq.js` is a vendored bundle (`@noble/post-quantum/ml-kem` + `@noble/curves/ed25519` x25519). To rebuild it:

```bash
cd tools/pq-vendor && npm install
cd ../.. && make pq-vendor
```

The server signs the CRX at runtime with `extension-key.pem` from the data directory; the embedded extension files are compiled into the binary via `embed.go`.

## API summary

| Endpoint | Auth | Description |
|---|---|---|
| `GET /healthz`, `GET /api/v1/info` | — | Status, version, protocol, PQ info, extension ID/version |
| `GET /api/v1/auth/salt?username=` | — | Salt for login |
| `POST /api/v1/auth/register` | invite (per mode) | Account + device + token |
| `POST /api/v1/auth/login` | — | Add/update device + token + `pwWrap` |
| `POST /api/v1/auth/logout`, `/change-password` | Bearer | Logout / change password |
| `GET /api/v1/me` | Bearer | Profile + quota + counters |
| `GET/POST /api/v1/devices`, `DELETE /devices/{id}` | Bearer | Device list / revoke |
| `POST/GET/DELETE /api/v1/keys/envelopes` | Bearer | Hybrid PQ key envelopes |
| `POST /api/v1/sync/append` | Bearer | Append encrypted entries (1..500) |
| `GET /api/v1/sync/changes?since=&limit=&collections=` | Bearer | Encrypted change stream |
| `GET /api/v1/sync/watch?since=&timeout=` | Bearer | Long-poll wake-up |
| `GET /api/v1/sync/state` | Bearer | Head/counters/quota |
| `POST/GET/DELETE /api/v1/snapshots` | Bearer | Encrypted versions |
| `POST/GET/DELETE /api/v1/inbox` | Bearer | Encrypted per-device message (send_tab) |
| `GET /ext/update.xml`, `/ext/helium-syncer.crx`, `/ext/helium-syncer.zip` | — | Extension distribution + auto-update |
| `GET /scripts/tweak.ps1`, `/scripts/tweak.sh`, `/install`, `/` | — | Tweak scripts + install page |

Full request/response schemas: [PROTOCOL.md](PROTOCOL.md).

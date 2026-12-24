# Heliumyncer Protocol (v1)

Sunucu protokolü `GET /api/v1/info` içindeki `protocol: 1` ile bildirilir.

## 1. Kriptografi

### 1.1 Şifre ve anahtar türetimi (istemci)

```
salt            = randomBytes(16)                      # hesap başına, sunucuda saklanır
masterKey       = PBKDF2-HMAC-SHA256(password, salt, 600000) -> 32 B
authKey         = HKDF-SHA256(ikm=masterKey, salt="helium-syncer-auth-v1",  info="auth key") -> 32 B
pwKey           = HKDF-SHA256(ikm=masterKey, salt="helium-syncer-wrap-v1",  info="password wrap key") -> 32 B
ADK             = randomBytes(32)                      # Account Data Key, asla sunucuya açık gitmez
pwWrap          = AES-256-GCM(pwKey, iv rastgele 12 B, ADK, AAD="helium-syncer-pw-wrap-v1")
                  -> {"v":1,"alg":"AES-256-GCM","n":"<b64 iv>","c":"<b64 ct+tag>"}
authKey -> sunucuya gider; sunucu SHA-256(authKey) hex'ini saklar (constant-time karşılaştırma).
```

### 1.2 Koleksiyon şifreleme

```
encKey(collection) = HKDF-SHA256(ikm=ADK, salt="helium-syncer-collection-v1", info="enc:<collection>") -> 32 B
data               = base64( nonce(12 B) || AES-256-GCM(encKey, nonce, UTF-8(JSON), AAD="helium-syncer:<collection>:v1") )
```

Sunucu `data`'yı hiç yorumlamaz. Aynı şema `snapshots` ve `inbox` kayıtlarında da kullanılır; `send_tab` inbox mesajları `collection="send_tab"` AAD'i ile şifrelenir.

Koleksiyon adları: `bookmarks`, `history`, `open_tabs`, `live_tabs`, `tab_groups`, `sessions`, `extensions`, `extension_settings`, `reading_list`, `settings`.

### 1.3 Post-quantum ready cihaz zarfları

Her cihaz kayıt/giriş sırasında iki açık anahtar bildirir:

- X25519 açık anahtarı (32 B)
- ML-KEM-768 encapsulation key (FIPS 203, 1184 B)

Cihaz A, ADK'sini cihaz B'ye şu hybrid zarf ile taşır:

```
ephSk, ephPk              = X25519 anahtar çifti
ss1                       = X25519(ephSk, B.x25519Pub)
ss2, mlkemCiphertext      = ML-KEM-768.Encapsulate(B.mlkemPub)      # 32 B, 1088 B
key                       = HKDF-SHA256(ikm=ss1||ss2,
                              salt="helium-syncer-pq-envelope-v1",
                              info="helium-syncer hybrid x25519 + mlkem768 -> aes-256-gcm v1") -> 32 B
nonce                     = randomBytes(12)
wrappedKey                = AES-256-GCM(key, nonce, ADK, AAD="helium-syncer pq envelope v1")

envelope = {
  "alg": "hybrid-x25519-mlkem768-aes256gcm",
  "ephPub": "<b64 32 B>",
  "mlkemCiphertext": "<b64 1088 B>",
  "nonce": "<b64 12 B>",
  "wrappedKey": "<b64 ct+tag>"
}
```

Alıcı `ss1 = X25519(B.x25519Priv, ephPub)` ve `ss2 = ML-KEM-768.Decapsulate(mlkemCiphertext, B.mlkemPriv)` ile aynı anahtarı türetir, ADK'yi açar ve kendi ADK'siyle eşleştiğini doğrular. Go (`crypto/ecdh`, `crypto/mlkem`) ve tarayıcı (`@noble/curves`, `@noble/post-quantum`) uygulamaları `extension/tests/pq-crosscheck.mjs` ile karşılıklı doğrulanır.

### 1.4 Cihaz PQ parmak izi

`sha256_hex(x25519PubB64 + "|" + mlkemPubB64)[:16]` — sunucu ve istemci aynı biçimi kullanır.

---

## 2. Kimlik doğrulama & cihazlar

- Token: 32 rastgele bayt `base64url`; DB'de yalnızca `sha256(token)` saklanır. İsteklerde `Authorization: Bearer <token>`.
- Davet kodu: `XXXX-XXXX-XXXX` (32 karakterlik alfabe, karışabilen harfler hariç); DB'de normalize edilmiş halinin SHA-256'sı, kalan kullanım ve opsiyonel son kullanma tarihi tutulur.
- `POST /api/v1/auth/register` gövdesi:
  ```json
  {
    "username": "kullanici", "invite": "XXXX-XXXX-XXXX",
    "salt": "<b64 16B>", "authKey": "<b64 32B>",
    "pwWrap": { ... },
    "device": { "id": "<uuid>", "name": "Ev PC", "platform": "windows",
                "x25519Pub": "<b64 32B>", "mlkemPub": "<b64 1184B>" }
  }
  ```
  Yanıt: `{token, userId, username, deviceId, pwWrap, quotaBytes, historyDays}`. Kayıt modu `invite` ise davet zorunlu; `closed` ise 403; `open` ise davetsiz.
- `GET /api/v1/auth/salt?username=` → `{username, salt}` (kullanıcı yoksa 404).
- `POST /api/v1/auth/login` gövdesi: `{username, authKey, device}`. Cihaz yoksa oluşturulur; varsa ad/platform/açık anahtarlar güncellenir. Yanıt `pwWrap` içerir (istemci ADK'yi açar).
- `POST /api/v1/auth/change-password` `{authKey, pwWrap}` — mevcut cihaz token'ı kalır, diğer token'lar silinir.
- `POST /api/v1/auth/logout` — mevcut token silinir.
- `GET /api/v1/me` — profil, kota/kullanım, cihaz/entry/snapshot/inbox sayıları, head seq.
- `GET /api/v1/devices` — cihazlar + PQ açık anahtarları + parmak izi.
- `DELETE /api/v1/devices/{id}` — cihazı, token'larını, inbox ve zarf kayıtlarını siler.
- `POST /api/v1/keys/envelopes` — `{to, alg, ephPub, mlkemCiphertext, nonce, wrappedKey}`; `GET` hedef cihazın zarflarını döner; `DELETE /{id}` onaylar.
- Giriş rate-limit: IP + kullanıcı başına 5 dakikada 20 başarısız deneme.

---

## 3. Senkronizasyon akışı

### 3.1 Kayıtlar (entries)

`POST /api/v1/sync/append`
```json
{ "entries": [ { "collection": "bookmarks", "data": "<b64 nonce||ct>", "ts": 1798068860000 } ] }
```
- 1..500 kayıt; kayıt başına çözülmüş boyut ≤ 8 MB; toplam hesap kotası varsayılan 1024 MB.
- Her kayda global artan bir `seq` (uint64) atanır; yanıt `{seqs, head, usedBytes}`.
- Kayıtlar `(seq, collection, deviceId, data, ts, createdAt)` olarak döner.

`GET /api/v1/sync/changes?since=<seq>&limit<=1000>&collections=a,b`
- `seq > since` kayıtları artan sırada döner: `{entries, head, hasMore}`.
- İstemci kendi `deviceId`'sinden gelen kayıtları uygulamaz, yine de cursor'ı ilerletir.
- `head < since` (sunucu verisi sıfırlanmış) ise istemci cursor'ı 0'a çeker.

`GET /api/v1/sync/watch?since=<seq>&timeout<=60`
- `head > since` ise hemen `{changed:true, head}`.
- Değilse yeni kayıt/snapshot/inbox/zarf gelene kadar (veya timeout) bekler; uyanınca `{changed:true, head}`, zaman aşımında `{changed:false, head}`.
- Uyandırma sinyali kullanıcı bazlı in-memory hub ile yayılır; bağlantı kapanınca abonelik temizlenir.

`GET /api/v1/sync/state` — head, kullanım/kota, sayaçlar.

### 3.2 Payload şemaları (şifreli JSON)

| Koleksiyon | Şema |
|---|---|
| `bookmarks` | `{deviceId, deviceName, ts, tree:{v:1, roots:[{slot, title, children:[{title,url}|{title,children}]}]}}` — tam ağaç anlık görüntüsü; çakışmada union merge |
| `history` | `{deviceId, deviceName, ts, visits:[{url, title, visitTime}]}` — batch |
| `open_tabs` | `{deviceId, deviceName, ts, tabs:[{key,url,title,pinned,active,index,windowIndex,groupKey,groupTitle,groupColor,groupCollapsed}], groups:[...]}` |
| `live_tabs` | `{deviceId, deviceName, ts, mode:"off"|"all"|"pinned_grouped", tabs:[...], groups:[...]}` |
| `tab_groups` | `{deviceId, deviceName, ts, groups:[{key,title,color,collapsed,tabs:[{url,title,pinned}]}]}` |
| `sessions` | `{deviceId, deviceName, ts, kind:"current", windows:[{focused, tabs:[{url,title,pinned,groupTitle,groupColor,groupCollapsed}]}]}` |
| `extensions` | `{deviceId, deviceName, ts, extensions:[{id,name,shortName,version,enabled,description,installType,mayDisable,homepageUrl,updateUrl,optionsUrl,isSelf,type}]}` |
| `extension_settings` | `{extId, name, label, ts, deviceId, deviceName, dataB64}` (append-only; son kayıt geçerli) |
| `reading_list` | `{deviceId, deviceName, ts, entries:[{url,title,hasBeenRead,creationTime,lastUpdateTime}]}` |
| `settings` | `{deviceId, deviceName, ts, privacy:{"area.key":{value,levelOfControl}}, prefs:{...}}` |

**Uygulama kuralları (istemci):** Koleksiyon tercihi kapalıysa uzak kayıt uygulanmaz. Bookmarks'ta yerel bekleyen değişiklik (`dirty`) varsa uzak ağaçla union merge yapılır; yoksa uzak ağaç doğrudan uygulanır. `settings` uygulanırken `chrome.privacy` ayarları ve `prefs` birleştirilir.

### 3.3 Snapshot'lar (sürüm / geri yükleme)

- `POST /api/v1/snapshots` `{collection, label, data}` → `{id, collection, label, deviceId, deviceName, size, createdAt}` (≤ 16 MB).
- `GET /api/v1/snapshots?collection=` → metadata listesi (en yeni önce).
- `GET /api/v1/snapshots/{id}` → metadata + `data`.
- `DELETE /api/v1/snapshots/{id}`.
- Snapshot `data`'sı aynı koleksiyon AAD'i ile şifrelenmiş payload'dır (ör. `bookmarks` snapshot'ı `bookmarks` payload şemasıyla aynıdır; `sessions` snapshot'ı `windows` içerir).
- İstemci: manuel sürüm + `bookmarks/settings/reading_list/sessions` için 10 dakikada bir değişiklik halinde otomatik yedek; koleksiyon başına en yeni 30 sürüm tutulur.

### 3.4 Inbox (sekme gönderme)

- `POST /api/v1/inbox` `{to, kind, data, ttlSec}` — `kind` `[a-z][a-z0-9_]{1,31}` (ör. `send_tab`), veri ≤ 1 MB, varsayılan TTL 7 gün (max 30 gün). `data`, `send_tab` koleksiyon AAD'i ile şifrelenmiş `{kind:"send_tab", v:1, url, title, sentAt}`.
- `GET /api/v1/inbox` — mevcut cihaza yönelik süresi dolmamış öğeler.
- `DELETE /api/v1/inbox/{id}` — hedef cihaz ack.

---

## 4. Eklenti dağıtımı & otomatik güncelleme

- Sunucu, veri dizinindeki `extension-key.pem` (RSA 2048) ile CRX3 imzalar. Eklenti ID'si `sha256(SPKI public key)[:16]`'nın hex nibble'larının `a-p` harflerine eşlenmesiyle hesaplanır.
- `GET /ext/helium-syncer.crx`: `Cr24` + sürüm 3 + header uzunluğu + protobuf `CrxFileHeader` (`sha256_with_rsa` proof + `signed_header_data` = `SignedData{crx_id}`) + zip. Zip içindeki `manifest.json`'a `update_url: "<publicUrl>/ext/update.xml"` eklenir.
- `GET /ext/update.xml`: Omaha `gupdate` XML'i (`appid`, `codebase`, `version`, `status="ok"`).
- `GET /ext/helium-syncer.zip`: `update_url` enjekte edilmeden unpacked kurulum için zip.
- `GET /install`: kurulum sayfası (CRX/ZIP bağlantıları, tweak komutları, sunucu/eklenti bilgisi).
- `GET /scripts/tweak.ps1`, `/scripts/tweak.sh`: Helium kapalıyken `Local State` yedeği alır, `browser.enabled_labs_experiments` listesine `extension-mime-request-handling@2` ekler, `<publicUrl>/install` adresini açar; `-Undo`/`--undo` yedeği geri yükler.

---

## 5. Hata biçimi

```json
{ "error": { "code": "invalid_invite", "message": "invite code already used" } }
```

Yaygın kodlar: `bad_json`, `invalid_username`, `invalid_device`, `invalid_invite`, `invite_required`, `registration_closed`, `username_taken`, `invalid_credentials`, `rate_limited`, `unauthorized`, `device_revoked`, `device_not_found`, `invalid_collection`, `entry_too_large`, `quota_exceeded`, `snapshot_too_large`, `snapshot_not_found`, `not_found`, `unsupported_alg`, `invalid_envelope`, `db_error`, `internal_error`.

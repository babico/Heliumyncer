# Heliumyncer

**Helium tarayıcısı için kendi sunucunda çalışan, uçtan uca şifreli (E2EE) ve post-quantum ready senkronizasyon sistemi.**

Go sunucu (GORM + SQLite) + Manifest V3 tarayıcı eklentisi + Helium tweak scriptleri + Docker. Tek `docker compose up` ile ayağa kalkar; eklentiyi kendi sunucundan dağıtır ve otomatik günceller.

> Depo: https://github.com/babico/Heliumyncer · Sürüm: `0.1.0` · Protokol: `1`

**Diller:** [English](README.md) | **Türkçe**

---

## Özellikler (istenen listenin tamamı)

| Özellik | Durum | Nasıl çalışır? |
|---|---|---|
| **Bookmarks** | ✅ | Taşınabilir ağaç (`{roots:[...]}`); yerel Chromium kimlikleri senkronize edilmez. İlk senkronda eşleşenler birleştirilir; iki cihaz aynı anda değiştirdiyse **union merge** (hiçbir taraf ezilmez). |
| **Geçmiş** | ✅ | Yeni ziyaretler şifreli batch'ler halinde yüklenir; diğer cihazların ziyaretleri gerçek zaman damgasıyla aranabilir arşive eklenir. Son 7 günün ziyaretleri ayrıca tarayıcının kendi geçmişine eklenir (API sınırı: ziyaret "şimdi" olarak yazılır). |
| **Açık sekmeler (liste)** | ✅ | Her cihaz açık sekmelerinin periyodik anlık görüntüsünü yayınlar; diğer cihazların listesi görüntülenir, tek tıkla açılır. |
| **Sekme gönderme** | ✅ | Aktif sekme (veya sağ tık menüsü) şifreli `send_tab` mesajı olarak hedef cihazın inbox'ına düşer; hedef cihaz sekmeyi açar ve bildirim gösterir. |
| **Canlı sekme aynası** | ✅ | Odaklı pencerenin sekmeleri (tümü ya da sadece sabitlenmiş + gruplu) değişiklik oldukça şifreli olarak yayınlanır; diğer cihazlar bunu ayrı, gizli bir "ayna" penceresinde gerçek zamanlı senkronlar (aç/kapat/gezin/pin/sırala/tab grubu). Ayna pencereleri tekrar yayınlanmaz (döngü yok). |
| **Tab grupları** | ✅ | Grup başlığı, rengi, daraltılmış durumu açık sekmeler/canlı ayna/oturum anlık görüntüleriyle taşınır ve geri yüklenirken yeniden oluşturulur. |
| **Oturumlar / snapshot** | ✅ | Açık pencerelerin/tab gruplarının anlık görüntüsü (`sessions` koleksiyonu) + isimli oturum sürümleri. Diğer cihazın son oturumu veya kayıtlı bir oturum sürümü tek tıkla geri yüklenir. |
| **Eklenti listesi + durum** | ✅ | `chrome.management` ile kurulu eklentiler ve açık/kapalı durumları cihaz bazında senkronize edilir; diğer cihazlardaki liste görülür. |
| **Eklenti kurulumu** | ✅ | Bu cihazda eksik olan (başka cihazda kurulu) eklentiler listelenir; **Kur** butonu Chrome Web Store sayfasını açar. (Chromium eklentileri başka eklentiyi sessizce kuramaz.) |
| **Eklenti ayarları** | ✅ | Heliumyncer kendi ayarlarını otomatik taşır. Tarayıcı diğer eklentilerin deposunu okumaya izin vermediği için diğer eklentilerin ayarları **şifreli ayar paketleri** (JSON/metin) olarak yüklenir, cihazlar arasında taşınır ve indirilebilir. |
| **Okuma listesi** | ✅ | `chrome.readingList` girişleri (URL, başlık, okundu durumu) iki yönlü senkronize edilir. API yoksa özellik devre dışı kalır. |
| **Ayarlar** | ✅ | `chrome.privacy` ile erişilebilen desteklenen tarayıcı gizlilik ayarları (network/services/websites) + Heliumyncer tercihleri. Tema/ana sayfa gibi iç `Preferences` alanları eklenti API'siyle erişilemediği için kapsam dışıdır. |
| **Sürüm / geri yükleme** | ✅ | Her koleksiyon için şifreli snapshot'lar: manuel sürüm kaydetme, otomatik yedekler (10 dk'da bir değişiklik varsa, koleksiyon başına son 30), listeleme, geri yükleme ve silme. |
| **E2EE — post-quantum ready** | ✅ | Veriler cihazda AES-256-GCM ile şifrelenir (ADK tabanlı). Cihaz anahtarı paylaşımı **hybrid X25519 + ML-KEM-768** + AES-256-GCM zarflarıyla yapılır. Sunucu yalnızca ciphertext görür. |
| **Go ile sıfırdan** | ✅ | Sunucu tamamen Go (`net/http`, `crypto/*`). |
| **ORM (GORM + SQLite)** | ✅ | Tüm veritabanı erişimi **GORM** (`gorm.io/gorm`) üzerinden: 8 model (`User`, `Invite`, `Token`, `Device`, `Entry`, `Snapshot`, `InboxItem`, `Envelope`), `AutoMigrate` ile otomatik şema, saf-Go SQLite sürücüsü (`github.com/glebarez/sqlite`, CGO yok), WAL + tek bağlantı. Ayrıntı: [Veritabanı & ORM](#veritabanı--orm-gorm). |
| **Docker** | ✅ | Çok aşamalı `Dockerfile` (Go build → distroless nonroot), `docker-compose.yml`, **host bind mount (`./data:/data`)** — named volume kullanılmaz. |
| **Sunucunun kendi eklentisi** | ✅ | Eklenti sunucuya gömülüdür; `/ext/helium-syncer.crx` (CRX3, RSA imzalı) + `/ext/helium-syncer.zip` + `/scripts/tweak.ps1` + `/scripts/tweak.sh` + `/install` sayfası. |
| **Helium tweak + install page** | ✅ | Tweak scripti Helium kapalıyken `Local State`'e `extension-mime-request-handling@2` flag'ini ekler (yedek alır, geri alınabilir) ve `/install` sayfasını açar. |
| **Otomatik güncelleme** | ✅ | CRX manifestine sunucunun `update_url`'i yazılır (`/ext/update.xml`, Omaha `gupdate` formatı). Sunucu yeni sürümle başlatıldığında eklenti buradan güncellenir (CRX, veri dizinindeki `extension-key.pem` ile imzalanır; eklenti ID'si sabit kalır). |
| **Windows / macOS / Linux** | ✅ | Eklenti tüm Chromium masaüstü platformlarında; tweak hem PowerShell (Windows) hem POSIX shell (macOS/Linux) olarak sunulur. Sunucu Linux/macOS/Windows'ta çalışır. |

### Kapsam dışı / bilinen sınırlar

- **Parola/autofill ve çerezler**: Chromium eklenti API'lerinde yoktur; senkronize edilmez.
- **Geçmiş zaman damgası**: Diğer cihazların ziyaretleri arşivde gerçek zamanıyla görünür; tarayıcının kendi geçmişine eklenen son 7 gün ziyareti "şimdi" zamanıyla görünür.
- **Eklenti ayarları**: Diğer eklentilerin iç `chrome.storage` verisi doğrudan okunamaz; ayar paketi yükle/indir yaklaşımı kullanılır.
- **Ayarlar**: `chrome.privacy` ile erişilebilen ayarlarla sınırlıdır.
- **Eklenti kurulumu**: Eksik eklentiler için mağaza sayfası açılır (otomatik kurulum Chromium tarafından engellenir).
- **Yerel gizli anahtar**: ADK, tarayıcı profilindeki `chrome.storage.local` içinde açık saklanır; profil diski güvenilir kabul edilir (diğer Chromium eklentileri gibi).
- **Tek hesap / profil**: Bir tarayıcı profilinde tek Heliumyncer hesabı.
- **Otomatik güncelleme**: Chromium'un `update_url` kontrol zamanlamasına bağlıdır; anında güncelleme için tarayıcıyı yeniden başlatmak gerekebilir.
- **Mobile**: Eklenti masaüstü Chromium içindir.

---

## Mimari

```
┌────────────────────────────── Cihaz A (Helium + Heliumyncer eklentisi) ─────────────────────────────┐
│  bookmark/history/tabs/tabGroups/management/readingList/privacy olayları                             │
│        │                                                                                             │
│        ▼                                                                                             │
│  Service Worker (background.js → lib/engine.js)                                                      │
│   • dirty kuyruğu + debounce + 1 dk alarm + long-poll watch                                          │
│   • lib/crypto.js: PBKDF2-SHA256(600k) → authKey + pwKey; ADK → HKDF → AES-256-GCM                  │
│   • lib/collections.js: koleksiyon başına payload üret / uygula / merge                              │
│   • lib/bookmarks.js · lib/tabs.js · lib/extensions.js                                               │
└───────────────────────────────────────────────┬──────────────────────────────────────────────────────┘
                                                │ HTTPS (veya güvenli LAN/Tailscale HTTP)
                                                ▼
┌────────────────────────────── Heliumyncer Sunucusu (Go + GORM/SQLite, Docker) ──────────────────────┐
│  /api/v1/auth/*     invite-only kayıt, salt, login, token (hash'li), cihaz listesi, şifre değiştir    │
│  /api/v1/sync/*     append (opaque entry) · changes (seq cursor) · watch (long-poll) · state         │
│  /api/v1/snapshots  şifreli sürümler (list/get/create/delete)                                        │
│  /api/v1/inbox      cihaza yönelik şifreli mesajlar (send_tab)                                       │
│  /api/v1/keys/*     hybrid PQ zarfları (X25519 + ML-KEM-768)                                         │
│  /ext/*             CRX3 (RSA), ZIP, update.xml · /scripts/tweak.* · /install                        │
│  SQLite (GORM): users, invites, tokens, devices, entries, snapshots, inbox_items, envelopes         │
└──────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

### Koleksiyonlar

`bookmarks` · `history` · `open_tabs` · `live_tabs` · `tab_groups` · `sessions` · `extensions` · `extension_settings` · `reading_list` · `settings` — hepsi şifreli `entries` akışında veya `snapshots` içinde tutulur.

### Güvenlik modeli

1. **Kayıt/Giriş:** Şifre → `PBKDF2-SHA256(password, salt, 600000)` → `masterKey`; `HKDF(masterKey, "helium-syncer-auth-v1")` → `authKey` (sunucuya gider, sunucu SHA-256'sını saklar); `HKDF(masterKey, "helium-syncer-wrap-v1")` → `pwKey`.
2. **ADK:** Hesap oluşturulurken rastgele 32 bayt **Account Data Key** üretilir; `pwWrap = AES-256-GCM(pwKey, ADK)` sunucuda saklanır. Sunucu ADK'yi veya şifreyi bilmez; yeni cihaz `pwWrap`'ı açar.
3. **Veri şifreleme:** Koleksiyon anahtarı `HKDF(ADK, "helium-syncer-collection-v1", "enc:<collection>")`; her kayıt rastgele 12 bayt nonce + AES-256-GCM, AAD `helium-syncer:<collection>:v1`. Sunucu yalnızca `base64(nonce||ciphertext+tag)` görür.
4. **Post-quantum ready:** Her cihaz X25519 + ML-KEM-768 (FIPS 203) anahtar çifti üretir ve açık anahtarlarını kayıt/girişte sunucuya bildirir. "PQ Eşleştir" ile bir cihaz ADK'yi hedef cihazın açık anahtarlarına **hybrid KEM** ile sarar: `ss = HKDF(X25519(ephSk, hedefX25519Pub) || ML-KEM-768.Encaps(hedefMlkemPub))` → AES-256-GCM(ADK). Hedef cihaz kendi private anahtarlarıyla açar ve ADK eşleşmesini doğrular. Ayrıca AES-256-GCM simetrik şifreleme "store-now-decrypt-later" tehdidine karşı post-quantum güvenli kabul edilir.
5. **Sunucu tarafı:** Token'lar rastgele 32 bayt, DB'de SHA-256 hash'i; davet kodları hash'li + tek kullanımlık/süreli; giriş denemeleri IP+kullanıcı bazında rate-limit; cihaz iptali token'ları siler; boyut/kota kontrolleri; LAN dışında plain HTTP için `--insecure-http` zorunlu.

Ayrıntılı sözleşme: [`docs/PROTOCOL.md`](docs/PROTOCOL.md).

---

## Depo yapısı

```
heliumyncer/
  cmd/helium-syncer/       # sunucu + CLI (serve, invite, users, devices, revoke, delete-user)
  cmd/pqcheck/             # Go↔JS PQ zarf uyumluluk aracı (geliştirici)
  internal/server/         # Go sunucu: config, models(GORM), auth, sync, crx, pq, hub, web/install.html
  extension/               # MV3 eklenti (Heliumyncer)
    manifest.json
    background.js          # service worker: olaylar + mesaj köprüsü
    lib/                   # crypto, api, store, engine, collections, bookmarks, tabs, extensions, pq.js (vendored)
    popup.html/js/css      # hızlı panel
    options.html/js/css    # tam kontrol paneli
    tests/                 # crypto, bookmarks, server-integration, pq-crosscheck
  scripts/tweak.ps1|sh     # Helium flag + install page açıcı (yedekli/geri alınabilir)
  deploy/                  # Caddy örneği
  tools/pq-vendor/         # @noble/post-quantum + @noble/curves bundle kaynağı
  Dockerfile · docker-compose.yml · Makefile
  docs/PROTOCOL.md
```

---

## Hızlı başlangıç (Docker, homelab / LAN)

```bash
git clone https://github.com/babico/Heliumyncer.git heliumyncer && cd heliumyncer
mkdir -p data && chown -R 1000:1000 data   # host bind mount; kendi UID/GID'in değilse: UID=$(id -u) GID=$(id -g) docker compose up -d
# Varsayılan: http://<host>:8799, LAN HTTP, invite-only
PUBLIC_URL=http://192.168.1.10:8799 docker compose up -d --build
docker compose logs helium-syncer        # ilk davet kodunu gösterir
```

- Sağlık: `curl http://192.168.1.10:8799/healthz` → `ok`
- Bilgi: `curl http://192.168.1.10:8799/api/v1/info`
- Kurulum sayfası: `http://192.168.1.10:8799/install`
- Veri: **host bind mount `./data` → `/data`** (`./data/helium-syncer.db` + `./data/extension-key.pem`). Named volume kullanılmaz; klasörü doğrudan kopyalayarak yedekleyebilirsin. `extension-key.pem` eklenti kimliğini ve otomatik güncelleme imzasını belirler — ikisini de yedekleyin.
- Container `user: "${UID:-1000}:${GID:-1000}"` ile çalışır (distroless nonroot yerine host kullanıcısı); `./data` yazılabilir olmalıdır. Linux'ta farklı kullanıcıysan: `sudo chown -R $(id -u):$(id -g) data` veya `UID=$(id -u) GID=$(id -g) docker compose up -d`.
- Eski bir named volume'dan (`helium-syncer-data`) taşıma: container'ı durdur, `docker run --rm -v helium-syncer-data:/from -v "$PWD/data:/to" alpine:3.20 sh -c 'cp -a /from/. /to/ && chown -R 1000:1000 /to'`, ardından `docker compose up -d --build`.
- Davet: `docker exec helium-syncer /helium-syncer invite --data /data`
- Kullanıcılar: `docker exec helium-syncer /helium-syncer users --data /data`
- Cihazlar: `docker exec helium-syncer /helium-syncer devices <kullanıcı> --data /data`
- Cihaz iptali: `docker exec helium-syncer /helium-syncer revoke <cihaz-id> --data /data`
- Kullanıcı silme: `docker exec helium-syncer /helium-syncer delete-user <kullanıcı> --data /data`

### Ortam değişkenleri

| Değişken | CLI bayrağı | Varsayılan | Açıklama |
|---|---|---|---|
| `HELIUM_SYNCER_ADDR` | `--addr` | `127.0.0.1:8080` (Docker: `:8080`) | Dinleme adresi |
| `HELIUM_SYNCER_DATA` | `--data` | OS'a göre (Docker: `/data`) | Veri dizini |
| `HELIUM_SYNCER_PUBLIC_URL` | `--public-url` | localhost'ta otomatik | Cihazların kullandığı taban URL |
| `HELIUM_SYNCER_INSECURE_HTTP` | `--insecure-http` | `false` | Localhost dışında düz HTTP'ye izin ver (yalnız güvenilir LAN/Tailscale) |
| `HELIUM_SYNCER_TRUST_PROXY` | `--trust-proxy` | `false` | Ters proxy başlıklarına güven |
| `HELIUM_SYNCER_REGISTRATION` | `--registration` | `invite` | `invite` · `open` · `closed` |
| `HELIUM_SYNCER_QUOTA_MB` | `--quota-mb` | `1024` | Hesap başına kota |
| `HELIUM_SYNCER_HISTORY_DAYS` | `--history-days` | `90` | Geçmiş sunucu saklama süresi |
| `HELIUM_SYNCER_TLS_CERT` / `_KEY` | `--tls-cert/--tls-key` | — | Doğrudan HTTPS |
| `HELIUM_SYNCER_LOG_FILE` | `--log-file` | stderr | Log dosyası |

### HTTPS (ters proxy: Nginx Proxy Manager veya Caddy)

Sunucu bir HTTPS ters proxy arkasında çalışacak şekilde tasarlanmıştır. Hem **Nginx Proxy Manager** hem **Caddy** desteklenir; kurulumunuza uygun olanı seçin. Her iki durumda da proje `.env` dosyasını ayarlayın (bkz. [`.env.example`](.env.example)):

```dotenv
PORT=8799
PUBLIC_URL=https://heliumyncer.example.com
INSECURE_HTTP=false
TRUST_PROXY=true
REGISTRATION=invite
```

ardından container'ı yeniden oluşturun. Eklentinin `update_url`'i, kurulum sayfası ve scriptler otomatik olarak HTTPS public URL'yi kullanır.

#### Seçenek A — Nginx Proxy Manager (mevcut proxy)

1. **Add Proxy Host:**
   - Domain: `heliumyncer.<alan-adin>`
   - Scheme: `http`, Forward host: `<docker-host-ip>`, Forward port: `8799` (host'a publish edilen port)
   - Alternatif: NPM container ile aynı Docker ağındaysa ikisini aynı ağa bağlayıp `helium-syncer:8080` adresine (container adı + iç port) forward edin.
   - **Websockets Upgrade** açık
2. **SSL sekmesi:** wildcard/alan adı Let's Encrypt sertifikanı seç; **Force SSL**, **HTTP/2** ve **HSTS** açık.
3. `docker compose up -d` çalıştırın.

#### Seçenek B — Caddy (aynı compose projesinde otomatik HTTPS)

`deploy/docker-compose.caddy.yml` + `deploy/Caddyfile`, Heliumyncer'ı Caddy ile birlikte başlatır; Caddy Let's Encrypt sertifikalarını otomatik alır ve yeniler (80/443 portları erişilebilir olmalı).

```bash
cd heliumyncer
SYNC_DOMAIN=heliumyncer.example.com PUBLIC_URL=https://heliumyncer.example.com \
  docker compose -f deploy/docker-compose.caddy.yml up -d --build
```

`deploy/Caddyfile` container'a 8080 portundan reverse proxy yapar:

```caddyfile
{$SYNC_DOMAIN:sync.example.com} {
	encode zstd gzip
	reverse_proxy helium-syncer:8080
}
```

---

## Veritabanı & ORM (GORM)

Sunucu tüm veritabanı erişimini **GORM** (`gorm.io/gorm`) ile yapar. Sürücü saf-Go SQLite'tır (`github.com/glebarez/sqlite`): CGO gerektirmez, dolayısıyla distroless statik imajla sorunsuz çalışır. Şema, `internal/server/models.go` içindeki `OpenDB()` fonksiyonunda `AutoMigrate` ile açılışta otomatik oluşturulur/güncellenir.

| Model | Tablo | Ne tutar? |
|---|---|---|
| `User` | `users` | kullanıcı adı, PBKDF2 salt, `SHA-256(authKey)` doğrulayıcı, `pwWrap` (şifreyle sarılı ADK), kota ve geçmiş ayarları, kullanım |
| `Invite` | `invites` | davet kodu hash'i, kalan kullanım hakkı, son kullanma tarihi |
| `Token` | `tokens` | bearer token'ın SHA-256 hash'i, bağlı kullanıcı/cihaz, son görülme |
| `Device` | `devices` | cihaz adı/platformu, X25519 ve ML-KEM-768 açık anahtarları |
| `Entry` | `entries` | şifreli senkron kayıtları: artan `seq` birincil anahtarı, koleksiyon, cihaz, `base64(nonce \|\| ciphertext+tag)`, boyut |
| `Snapshot` | `snapshots` | şifreli sürüm/geri yükleme noktaları: koleksiyon, etiket, veri, boyut |
| `InboxItem` | `inbox_items` | cihaza yönelik şifreli mesajlar (`send_tab`), TTL |
| `Envelope` | `envelopes` | hybrid PQ anahtar zarfları: X25519 ephemeral açık anahtar, ML-KEM-768 ciphertext, nonce, sarılı ADK |

- **Bağlantı:** tek bağlantı (`MaxOpenConns(1)`), `PRAGMA journal_mode=WAL`, `PRAGMA busy_timeout=5000`, `PRAGMA foreign_keys=ON` — eşzamanlı HTTP handler'larında `SQLITE_BUSY` oluşmaması için.
- **Dosya:** `./data/helium-syncer.db` (host bind mount, `./data:/data`). WAL modu nedeniyle yanında `helium-syncer.db-wal` ve `helium-syncer.db-shm` dosyaları da bulunur.
- **Yedek:** container'ı durdurup (`docker compose stop helium-syncer`) `data/` klasörünün tamamını kopyalayın; en azından `.db`, `-wal`, `-shm` üçlüsünü birlikte alın. `extension-key.pem`'i de yedekleyin.
- **CLI:** `invite`, `users`, `devices`, `revoke`, `delete-user` komutları aynı GORM modelleri üzerinden çalışır; sunucu ayaktayken de kullanılabilir.

---

## Helium'u bağlama

1. **Helium'u tamamen kapat** (tüm pencereler).
2. Tweak scriptini çalıştır:
   - **Windows PowerShell:**
     ```powershell
     $env:HELIUM_SYNCER_SERVER='http://192.168.1.10:8799'; irm 'http://192.168.1.10:8799/scripts/tweak.ps1' | iex
     ```
   - **macOS / Linux:**
     ```sh
     curl -fsSL 'http://192.168.1.10:8799/scripts/tweak.sh' | sh -s -- --server 'http://192.168.1.10:8799'
     ```
   - Geri al: `-Undo` / `--undo`.
3. Tweak, Helium'u `http://192.168.1.10:8799/install` sayfasıyla açar. **Eklentiyi Kur** → **Add extension**.
4. Açılan ayar sayfasında **Hesap Oluştur**: davet kodu + kullanıcı adı + şifre (en az 8 karakter) + cihaz adı.
5. Diğer cihazlarda aynı adımları yapıp **Giriş Yap**.
6. İlk senkrondan sonra eklenti kendini sunucudan günceller (`/ext/update.xml`).

> Tweak yalnızca `Local State` içindeki `browser.enabled_labs_experiments` listesine `extension-mime-request-handling@2` ekler; ilk çalıştırmada `Local State.helium-syncer.bak` yedeği alınır.

### Manuel kurulum (tweak istemezsen)

`/install` sayfasındaki **Unpacked ZIP indir** bağlantısıyla zipi indir, çıkar; `chrome://extensions` → Geliştirici modu → **Paketlenmemiş öğeyi yükle**. Not: mağaza dışı kurulumda otomatik güncelleme için tweak'teki flag gerekir; CRX yolu da bu flag'i ister.

---

## Geliştirme & testler

```bash
# Go sunucu testleri (auth, invite, sync, watch, snapshot, inbox, PQ, CRX)
go test ./...

# JS kripto testleri (PBKDF2/HKDF, ADK wrap, AES-GCM, hybrid PQ)
node extension/tests/crypto.test.mjs
node extension/tests/bookmarks.test.mjs

# Go ↔ JS PQ zarf uyumu (ML-KEM-768 seed türetimi + X25519 + HKDF + AES-GCM)
node extension/tests/pq-crosscheck.mjs

# JS kripto/API ↔ gerçek Go sunucu entegrasyonu
go run ./cmd/helium-syncer serve --addr 127.0.0.1:8899 --data /tmp/hs-it --registration open &
node extension/tests/server-integration.mjs http://127.0.0.1:8899
```

`extension/lib/pq.js` vendored bir bundle'dır (`@noble/post-quantum/ml-kem` + `@noble/curves/ed25519` x25519). Yeniden üretmek için:

```bash
cd tools/pq-vendor && npm install
cd ../.. && make pq-vendor
```

Sunucu CRX'i çalışma zamanında, veri dizinindeki `extension-key.pem` ile imzalar; gömülü eklenti dosyaları `embed.go` üzerinden binary'ye gömülüdür.

---

## API özeti

| Endpoint | Auth | Açıklama |
|---|---|---|
| `GET /healthz`, `GET /api/v1/info` | — | Durum, sürüm, protokol, PQ bilgisi, eklenti ID/sürüm |
| `GET /api/v1/auth/salt?username=` | — | Giriş için salt |
| `POST /api/v1/auth/register` | davet (moda göre) | Hesap + cihaz + token |
| `POST /api/v1/auth/login` | — | Cihaz ekle/güncelle + token + `pwWrap` |
| `POST /api/v1/auth/logout`, `/change-password` | Bearer | Oturum kapatma / şifre değiştirme |
| `GET /api/v1/me` | Bearer | Profil + kota + sayaçlar |
| `GET/POST /api/v1/devices`, `DELETE /devices/{id}` | Bearer | Cihaz listesi / iptal |
| `POST/GET/DELETE /api/v1/keys/envelopes` | Bearer | Hybrid PQ anahtar zarfları |
| `POST /api/v1/sync/append` | Bearer | Şifreli kayıt ekleme (1..500) |
| `GET /api/v1/sync/changes?since=&limit=&collections=` | Bearer | Şifreli değişiklik akışı |
| `GET /api/v1/sync/watch?since=&timeout=` | Bearer | Long-poll uyandırma |
| `GET /api/v1/sync/state` | Bearer | Head/sayaç/kota |
| `POST/GET/DELETE /api/v1/snapshots` | Bearer | Şifreli sürümler |
| `POST/GET/DELETE /api/v1/inbox` | Bearer | Cihaza yönelik şifreli mesaj (send_tab) |
| `GET /ext/update.xml`, `/ext/helium-syncer.crx`, `/ext/helium-syncer.zip` | — | Eklenti dağıtımı + otomatik güncelleme |
| `GET /scripts/tweak.ps1`, `/scripts/tweak.sh`, `/install`, `/` | — | Tweak scriptleri + kurulum sayfası |

Tam istek/yanıt şemaları: [`docs/PROTOCOL.md`](docs/PROTOCOL.md).

---

## Lisans

**WTFPL v2** — Copyright (C) 2026 Müslüm Barış Korkmazer. Metnin tamamı: [`LICENSE`](LICENSE).

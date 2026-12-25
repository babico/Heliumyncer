# Heliumyncer

**Helium tarayıcısı için kendi sunucunda çalışan, uçtan uca şifreli (E2EE) ve post-quantum ready senkronizasyon.**

Go sunucu (GORM + SQLite) + Manifest V3 eklentisi (İngilizce / Türkçe) + opsiyonel yerel yardımcı (native helper) + Helium tweak scriptleri + Docker.

**Diller:** [English](README.md) | **Türkçe**

![Heliumyncer ayarlar paneli — kişisel bilgiler bulanıklaştırıldı](docs/images/ui-overview.png)

*Ayarlar paneli (demo veriler; kişisel bilgiler bulanıklaştırıldı).*

## Özellikler

- **Bookmarks** — taşınabilir ağaç senkronu; çakışmada union merge (hiçbir taraf ezilmez).
- **Geçmiş** — cihazlar arası şifreli, aranabilir arşiv; son 7 gün tarayıcı geçmişine aktarılır.
- **Açık sekmeler & sekme gönderme** — diğer cihazların sekmelerini gör, uzaktan aç; aktif sekmeyi popup, panel veya sağ tık menüsüyle gönder.
- **Canlı sekme aynası & tab grupları** — odaklı pencereyi gerçek zamanlı aynala (tüm sekmeler ya da sabitlenmiş + gruplu); gruplar, pinler ve sıra korunur.
- **Oturumlar & sürümler** — açık pencere anlık görüntüsü, isimli oturum sürümleri ve koleksiyon başına manuel/otomatik şifreli snapshot'lar; geri yükleme.
- **Eklentiler** — cihaz bazında kurulu liste + açık/kapalı durumu, aç/kapa, eksikler için tek tıkla CRX kurulumu (mağaza sayfası yedeği, toplu kurulum) ve yerel yardımcı ile şifreli eklenti ayarı yedekleme/geri yükleme.
- **Okuma listesi & ayarlar** — iki yönlü okuma listesi senkronu, `chrome.privacy` senkronu ve yerel yardımcı ile profil ayarları (ana sayfa, başlangıç sayfaları, indirme klasörü, kaydetme sorma).
- **E2EE, post-quantum ready** — AES-256-GCM veri şifreleme; hybrid X25519 + ML-KEM-768 cihaz anahtar zarfları.
- **Sunucu** — Go, GORM + SQLite, Docker, bind mount `./data`; CRX3 eklentisini, otomatik güncelleme manifestini, tweak scriptlerini, çift dilli kurulum sayfasını ve derlenmiş yerel yardımcıları sunar.
- **İngilizce / Türkçe arayüz** — eklenti tarayıcı dilini otomatik algılar; panelden dil değiştirilebilir.
- **Windows / macOS / Linux** — PowerShell ve POSIX shell tweak scriptleri; üç platform için native helper (amd64/arm64).

Tam özellik listesi ve sınırlar: [docs/FEATURES.md](docs/FEATURES.md).

## Kurulum

```bash
git clone https://github.com/babico/Heliumyncer.git heliumyncer && cd heliumyncer
mkdir -p data && chown -R 1000:1000 data
PUBLIC_URL=http://192.168.1.10:8799 docker compose up -d --build
docker compose logs helium-syncer   # ilk davet kodunu gösterir
```

HTTPS (Nginx Proxy Manager veya Caddy), ortam değişkenleri, CLI, yedekleme: [docs/INSTALL.md](docs/INSTALL.md).

## Kullanım

1. Helium'u tamamen kapat ve sunucunun sunduğu tweak scriptini çalıştır (veya unpacked ZIP'i manuel kur). Tweak, Helium'un CRX kurulum flag'ini açar ve opsiyonel yerel yardımcıyı kurar.
2. Açılan `/install` sayfasında **Eklentiyi Kur** → **Add extension**.
3. Davet koduyla hesap oluştur; diğer cihazlarda aynı adımları yapıp **Giriş Yap**.
4. Araç çubuğu popup'ını hızlı işlemler için, paneli ise senkron kapsamı, geçmiş, sekmeler, oturumlar, eklentiler, eklenti ayarları, okuma listesi, ayarlar, sürümler, cihazlar/PQ ve dil için kullan.

Adım adım panel rehberi: [docs/USAGE.md](docs/USAGE.md).

## Katkı Verme

Issue ve PR'lar memnuniyetle karşılanır. PR öncesi `go test ./...`, `go vet ./...` ve `extension/tests/` altındaki JS testlerini çalıştır. Kurallar: [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md).

## Dokümanlar

- [Özellikler & sınırlar](docs/FEATURES.md)
- [Kurulum & HTTPS](docs/INSTALL.md)
- [Kullanım](docs/USAGE.md)
- [Yerel yardımcı (native helper)](docs/HELPER.md)
- [Mimari & güvenlik](docs/ARCHITECTURE.md)
- [Veritabanı & ORM (GORM)](docs/DATABASE.md)
- [Protokol](docs/PROTOCOL.md)
- [Geliştirme & API](docs/DEVELOPMENT.md)
- [Katkı verme](docs/CONTRIBUTING.md)

## Lisans

**WTFPL v2** — Copyright (C) 2026 Müslüm Barış Korkmazer. Metnin tamamı: [LICENSE](LICENSE).

package server

import (
	"fmt"
	"os"
	"path/filepath"
	"time"

	"github.com/glebarez/sqlite"
	"gorm.io/gorm"
	"gorm.io/gorm/logger"
)

// User is an account. The server never stores the password or the data
// encryption key: only the client-side auth verifier and the password-wrapped
// Account Data Key (PWWrap, opaque JSON) are stored.
type User struct {
	ID          string `gorm:"primaryKey;size:36"`
	Username    string `gorm:"uniqueIndex;size:64;not null"`
	Salt        string `gorm:"not null"` // base64, 16 random bytes
	AuthHash    string `gorm:"not null"` // hex SHA-256 of the client auth key
	PWWrap      string `gorm:"type:text;not null"`
	QuotaBytes  int64  `gorm:"not null"`
	HistoryDays int    `gorm:"not null"`
	UsedBytes   int64  `gorm:"not null;default:0"`
	CreatedAt   time.Time
}

// Invite is a hashed registration invite code.
type Invite struct {
	CodeHash  string `gorm:"primaryKey;size:64"`
	UsesLeft  int    `gorm:"not null"`
	ExpiresAt *time.Time
	CreatedAt time.Time
}

// Token is a hashed bearer token bound to one user and one device.
type Token struct {
	Hash       string `gorm:"primaryKey;size:64"`
	UserID     string `gorm:"index;not null"`
	DeviceID   string `gorm:"index;not null"`
	CreatedAt  time.Time
	LastSeenAt time.Time
}

// Device is a registered browser installation. Public keys are used for
// hybrid post-quantum (X25519 + ML-KEM-768) key envelopes.
type Device struct {
	ID         string `gorm:"primaryKey;size:36"`
	UserID     string `gorm:"index;not null"`
	Name       string `gorm:"size:100;not null"`
	Platform   string `gorm:"size:64"`
	X25519Pub  string `gorm:"size:128;not null"`  // base64, 32 bytes
	MLKEMPub   string `gorm:"type:text;not null"` // base64, 1184 bytes (ML-KEM-768 encap key)
	CreatedAt  time.Time
	LastSeenAt time.Time
}

// Entry is one opaque encrypted change-log entry. The server never inspects
// Data; it is produced by the extension with AES-256-GCM under a key derived
// from the Account Data Key.
type Entry struct {
	Seq        uint64 `gorm:"primaryKey;autoIncrement"`
	UserID     string `gorm:"index:idx_entry_user_seq,priority:1;not null"`
	Collection string `gorm:"size:48;index;not null"`
	DeviceID   string `gorm:"size:36;index;not null"`
	Data       string `gorm:"type:text;not null"` // base64(nonce || ciphertext+tag)
	ClientTS   int64
	Size       int
	CreatedAt  time.Time `gorm:"index"`
}

// Snapshot is an encrypted version/restore point for a collection.
type Snapshot struct {
	ID         string `gorm:"primaryKey;size:36"`
	UserID     string `gorm:"index:idx_snap_user_coll,priority:1;not null"`
	Collection string `gorm:"index:idx_snap_user_coll,priority:2;size:48;not null"`
	Label      string `gorm:"size:200"`
	DeviceID   string `gorm:"size:36"`
	Data       string `gorm:"type:text;not null"` // base64(nonce || ciphertext+tag)
	Size       int
	CreatedAt  time.Time
}

// InboxItem is an opaque message routed to a single device (e.g. send-tab).
type InboxItem struct {
	ID         string `gorm:"primaryKey;size:36"`
	UserID     string `gorm:"index:idx_inbox_user_to,priority:1;not null"`
	ToDevice   string `gorm:"index:idx_inbox_user_to,priority:2;not null"`
	FromDevice string `gorm:"size:36;not null"`
	Kind       string `gorm:"size:32;not null"`
	Data       string `gorm:"type:text;not null"` // base64(nonce || ciphertext+tag)
	Size       int
	CreatedAt  time.Time
	ExpiresAt  time.Time `gorm:"index"`
}

// Envelope is a hybrid X25519 + ML-KEM-768 wrapped Account Data Key addressed
// to a specific device. The server stores it opaquely and relays it.
type Envelope struct {
	ID              string `gorm:"primaryKey;size:36"`
	UserID          string `gorm:"index:idx_env_user_to,priority:1;not null"`
	ToDevice        string `gorm:"index:idx_env_user_to,priority:2;not null"`
	FromDevice      string `gorm:"size:36;not null"`
	Alg             string `gorm:"size:64;not null"`
	EphPub          string `gorm:"size:128;not null"`  // base64, X25519 ephemeral public key (32 B)
	MLKEMCiphertext string `gorm:"type:text;not null"` // base64, ML-KEM-768 ciphertext (1088 B)
	Nonce           string `gorm:"size:64;not null"`   // base64, 12 B
	WrappedKey      string `gorm:"type:text;not null"` // base64, AES-256-GCM(ADK)
	CreatedAt       time.Time
}

// OpenDB opens SQLite through GORM (pure-Go modernc driver) and migrates the
// schema. One connection is used so SQLite never returns SQLITE_BUSY under
// concurrent handlers.
func OpenDB(path string) (*gorm.DB, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return nil, fmt.Errorf("create data dir: %w", err)
	}
	db, err := gorm.Open(sqlite.Open(path), &gorm.Config{
		Logger: logger.Default.LogMode(logger.Silent),
	})
	if err != nil {
		return nil, fmt.Errorf("open sqlite: %w", err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		return nil, err
	}
	sqlDB.SetMaxOpenConns(1)
	sqlDB.SetMaxIdleConns(1)
	// Pragmas are safe with a single connection and improve durability.
	_ = db.Exec("PRAGMA busy_timeout = 5000").Error
	_ = db.Exec("PRAGMA journal_mode = WAL").Error
	_ = db.Exec("PRAGMA foreign_keys = ON").Error
	if err := db.AutoMigrate(&User{}, &Invite{}, &Token{}, &Device{}, &Entry{}, &Snapshot{}, &InboxItem{}, &Envelope{}); err != nil {
		return nil, fmt.Errorf("migrate: %w", err)
	}
	return db, nil
}

package server

import (
	"encoding/base64"
	"errors"
	"net/http"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"gorm.io/gorm"
)

const (
	maxEntryBytes    = 8 << 20
	maxSnapshotBytes = 16 << 20
	maxInboxBytes    = 1 << 20
	maxAppendEntries = 500
)

var (
	collectionRe = regexp.MustCompile(`^[a-z][a-z0-9_]{1,40}$`)
	kindRe       = regexp.MustCompile(`^[a-z][a-z0-9_]{1,31}$`)
)

var allowedCollections = map[string]bool{
	"bookmarks":          true,
	"history":            true,
	"open_tabs":          true,
	"live_tabs":          true,
	"tab_groups":         true,
	"sessions":           true,
	"extensions":         true,
	"extension_settings": true,
	"reading_list":       true,
	"settings":           true,
}

func validCollection(c string) bool {
	return collectionRe.MatchString(c) && allowedCollections[c]
}

func (s *Server) headSeq(userID string) uint64 {
	var seq uint64
	row := s.db.Raw("SELECT COALESCE(MAX(seq), 0) FROM entries WHERE user_id = ?", userID).Row()
	_ = row.Scan(&seq)
	return seq
}

func (s *Server) adjustUsed(userID string, delta int64) {
	if delta == 0 {
		return
	}
	_ = s.db.Model(&User{}).Where("id = ?", userID).UpdateColumn("used_bytes",
		gorm.Expr("CASE WHEN used_bytes + ? < 0 THEN 0 ELSE used_bytes + ? END", delta, delta)).Error
}

func (s *Server) checkQuota(tx *gorm.DB, userID string, add int64) error {
	var u User
	if err := tx.First(&u, "id = ?", userID).Error; err != nil {
		return err
	}
	if add > 0 && u.UsedBytes+add > u.QuotaBytes {
		return &domainError{status: http.StatusRequestEntityTooLarge, code: "quota_exceeded", message: "account storage quota exceeded"}
	}
	return nil
}

// ---------- append / changes / watch / state ----------

type appendEntryReq struct {
	Collection string `json:"collection"`
	Data       string `json:"data"`
	TS         int64  `json:"ts"`
}

func (s *Server) handleAppend(w http.ResponseWriter, r *http.Request, a AuthInfo) {
	var req struct {
		Entries []appendEntryReq `json:"entries"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "bad_json", err.Error())
		return
	}
	if len(req.Entries) == 0 || len(req.Entries) > maxAppendEntries {
		writeError(w, http.StatusBadRequest, "invalid_entries", "entries must contain 1..500 items")
		return
	}
	type validated struct {
		collection string
		data       string
		ts         int64
		size       int
	}
	now := s.now()
	v := make([]validated, 0, len(req.Entries))
	var total int64
	for i := range req.Entries {
		e := &req.Entries[i]
		if !validCollection(e.Collection) {
			writeError(w, http.StatusBadRequest, "invalid_collection", "unknown collection: "+e.Collection)
			return
		}
		raw, err := base64.StdEncoding.DecodeString(strings.TrimSpace(e.Data))
		if err != nil || len(raw) == 0 {
			writeError(w, http.StatusBadRequest, "invalid_data", "entry data must be non-empty base64")
			return
		}
		if len(raw) > maxEntryBytes {
			writeError(w, http.StatusBadRequest, "entry_too_large", "entry exceeds 8 MB")
			return
		}
		ts := e.TS
		if ts == 0 {
			ts = now.UnixMilli()
		}
		total += int64(len(raw))
		v = append(v, validated{collection: e.Collection, data: strings.TrimSpace(e.Data), ts: ts, size: len(raw)})
	}

	seqs := make([]uint64, 0, len(v))
	err := s.db.Transaction(func(tx *gorm.DB) error {
		if err := s.checkQuota(tx, a.User.ID, total); err != nil {
			return err
		}
		for _, item := range v {
			ent := Entry{
				UserID: a.User.ID, Collection: item.collection, DeviceID: a.Device.ID,
				Data: item.data, ClientTS: item.ts, Size: item.size, CreatedAt: now,
			}
			if err := tx.Create(&ent).Error; err != nil {
				return err
			}
			seqs = append(seqs, ent.Seq)
		}
		return tx.Model(&User{}).Where("id = ?", a.User.ID).UpdateColumn("used_bytes", gorm.Expr("used_bytes + ?", total)).Error
	})
	if err != nil {
		writeDomainError(w, err)
		return
	}
	head := s.headSeq(a.User.ID)
	s.hub.Notify(a.User.ID)
	var used int64
	_ = s.db.Model(&User{}).Where("id = ?", a.User.ID).Select("used_bytes").Scan(&used).Error
	writeJSON(w, http.StatusOK, map[string]any{"seqs": seqs, "head": head, "usedBytes": used})
}

type changeEntry struct {
	Seq        uint64    `json:"seq"`
	Collection string    `json:"collection"`
	DeviceID   string    `json:"deviceId"`
	Data       string    `json:"data"`
	TS         int64     `json:"ts"`
	CreatedAt  time.Time `json:"createdAt"`
}

func (s *Server) handleChanges(w http.ResponseWriter, r *http.Request, a AuthInfo) {
	since := parseUint(r.URL.Query().Get("since"), 0)
	limit := int(parseUint(r.URL.Query().Get("limit"), 500))
	if limit < 1 {
		limit = 500
	}
	if limit > 1000 {
		limit = 1000
	}
	var collections []string
	if c := strings.TrimSpace(r.URL.Query().Get("collections")); c != "" {
		for _, part := range strings.Split(c, ",") {
			part = strings.TrimSpace(part)
			if part == "" {
				continue
			}
			if !validCollection(part) {
				writeError(w, http.StatusBadRequest, "invalid_collection", "unknown collection: "+part)
				return
			}
			collections = append(collections, part)
		}
	}
	q := s.db.Where("user_id = ? AND seq > ?", a.User.ID, since)
	if len(collections) > 0 {
		q = q.Where("collection IN ?", collections)
	}
	var rows []Entry
	if err := q.Order("seq asc").Limit(limit).Find(&rows).Error; err != nil {
		writeError(w, http.StatusInternalServerError, "db_error", "could not read changes")
		return
	}
	out := make([]changeEntry, 0, len(rows))
	for _, e := range rows {
		out = append(out, changeEntry{
			Seq: e.Seq, Collection: e.Collection, DeviceID: e.DeviceID,
			Data: e.Data, TS: e.ClientTS, CreatedAt: e.CreatedAt,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"entries": out,
		"head":    s.headSeq(a.User.ID),
		"hasMore": len(rows) == limit,
	})
}

func (s *Server) handleWatch(w http.ResponseWriter, r *http.Request, a AuthInfo) {
	since := parseUint(r.URL.Query().Get("since"), 0)
	timeout := time.Duration(parseUint(r.URL.Query().Get("timeout"), 25)) * time.Second
	if timeout <= 0 {
		timeout = 25 * time.Second
	}
	if timeout > 60*time.Second {
		timeout = 60 * time.Second
	}
	ch, unsubscribe := s.hub.Subscribe(a.User.ID)
	defer unsubscribe()

	if head := s.headSeq(a.User.ID); head > since {
		writeJSON(w, http.StatusOK, map[string]any{"changed": true, "head": head})
		return
	}
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	select {
	case <-r.Context().Done():
		return
	case <-timer.C:
		writeJSON(w, http.StatusOK, map[string]any{"changed": false, "head": s.headSeq(a.User.ID)})
	case <-ch:
		writeJSON(w, http.StatusOK, map[string]any{"changed": true, "head": s.headSeq(a.User.ID)})
	}
}

func (s *Server) handleState(w http.ResponseWriter, r *http.Request, a AuthInfo) {
	var entries, snapshots, inbox, envelopes, devices int64
	s.db.Model(&Entry{}).Where("user_id = ?", a.User.ID).Count(&entries)
	s.db.Model(&Snapshot{}).Where("user_id = ?", a.User.ID).Count(&snapshots)
	s.db.Model(&InboxItem{}).Where("user_id = ? AND to_device = ?", a.User.ID, a.Device.ID).Count(&inbox)
	s.db.Model(&Envelope{}).Where("user_id = ? AND to_device = ?", a.User.ID, a.Device.ID).Count(&envelopes)
	s.db.Model(&Device{}).Where("user_id = ?", a.User.ID).Count(&devices)
	writeJSON(w, http.StatusOK, map[string]any{
		"head":        s.headSeq(a.User.ID),
		"usedBytes":   a.User.UsedBytes,
		"quotaBytes":  a.User.QuotaBytes,
		"historyDays": a.User.HistoryDays,
		"entries":     entries,
		"snapshots":   snapshots,
		"inbox":       inbox,
		"envelopes":   envelopes,
		"devices":     devices,
	})
}

// ---------- snapshots / versions ----------

type snapshotView struct {
	ID         string    `json:"id"`
	Collection string    `json:"collection"`
	Label      string    `json:"label"`
	DeviceID   string    `json:"deviceId"`
	DeviceName string    `json:"deviceName,omitempty"`
	Size       int       `json:"size"`
	CreatedAt  time.Time `json:"createdAt"`
}

func (s *Server) snapshotDeviceName(userID, deviceID string) string {
	var d Device
	if err := s.db.Where("id = ? AND user_id = ?", deviceID, userID).First(&d).Error; err == nil {
		return d.Name
	}
	return ""
}

func (s *Server) handleCreateSnapshot(w http.ResponseWriter, r *http.Request, a AuthInfo) {
	var req struct {
		Collection string `json:"collection"`
		Label      string `json:"label"`
		Data       string `json:"data"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "bad_json", err.Error())
		return
	}
	if !validCollection(req.Collection) {
		writeError(w, http.StatusBadRequest, "invalid_collection", "unknown collection: "+req.Collection)
		return
	}
	raw, err := base64.StdEncoding.DecodeString(strings.TrimSpace(req.Data))
	if err != nil || len(raw) == 0 {
		writeError(w, http.StatusBadRequest, "invalid_data", "data must be non-empty base64")
		return
	}
	if len(raw) > maxSnapshotBytes {
		writeError(w, http.StatusBadRequest, "snapshot_too_large", "snapshot exceeds 16 MB")
		return
	}
	label := strings.TrimSpace(req.Label)
	if len([]rune(label)) > 160 {
		label = string([]rune(label)[:160])
	}
	now := s.now()
	snap := Snapshot{
		ID: uuid.NewString(), UserID: a.User.ID, Collection: req.Collection, Label: label,
		DeviceID: a.Device.ID, Data: strings.TrimSpace(req.Data), Size: len(raw), CreatedAt: now,
	}
	err = s.db.Transaction(func(tx *gorm.DB) error {
		if err := s.checkQuota(tx, a.User.ID, int64(len(raw))); err != nil {
			return err
		}
		if err := tx.Create(&snap).Error; err != nil {
			return err
		}
		return tx.Model(&User{}).Where("id = ?", a.User.ID).UpdateColumn("used_bytes", gorm.Expr("used_bytes + ?", len(raw))).Error
	})
	if err != nil {
		writeDomainError(w, err)
		return
	}
	s.hub.Notify(a.User.ID)
	writeJSON(w, http.StatusCreated, snapshotView{
		ID: snap.ID, Collection: snap.Collection, Label: snap.Label, DeviceID: snap.DeviceID,
		DeviceName: a.Device.Name, Size: snap.Size, CreatedAt: snap.CreatedAt,
	})
}

func (s *Server) handleListSnapshots(w http.ResponseWriter, r *http.Request, a AuthInfo) {
	q := s.db.Where("user_id = ?", a.User.ID)
	if c := strings.TrimSpace(r.URL.Query().Get("collection")); c != "" {
		if !validCollection(c) {
			writeError(w, http.StatusBadRequest, "invalid_collection", "unknown collection: "+c)
			return
		}
		q = q.Where("collection = ?", c)
	}
	limit := int(parseUint(r.URL.Query().Get("limit"), 200))
	if limit < 1 || limit > 500 {
		limit = 200
	}
	var rows []Snapshot
	if err := q.Order("created_at desc").Limit(limit).Find(&rows).Error; err != nil {
		writeError(w, http.StatusInternalServerError, "db_error", "could not list snapshots")
		return
	}
	names := map[string]string{}
	var devs []Device
	_ = s.db.Where("user_id = ?", a.User.ID).Find(&devs).Error
	for _, d := range devs {
		names[d.ID] = d.Name
	}
	out := make([]snapshotView, 0, len(rows))
	for _, sn := range rows {
		out = append(out, snapshotView{
			ID: sn.ID, Collection: sn.Collection, Label: sn.Label, DeviceID: sn.DeviceID,
			DeviceName: names[sn.DeviceID], Size: sn.Size, CreatedAt: sn.CreatedAt,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"snapshots": out})
}

func (s *Server) handleGetSnapshot(w http.ResponseWriter, r *http.Request, a AuthInfo) {
	id := r.PathValue("id")
	var sn Snapshot
	if err := s.db.Where("id = ? AND user_id = ?", id, a.User.ID).First(&sn).Error; err != nil {
		writeError(w, http.StatusNotFound, "snapshot_not_found", "snapshot not found")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"id": sn.ID, "collection": sn.Collection, "label": sn.Label,
		"deviceId": sn.DeviceID, "deviceName": s.snapshotDeviceName(a.User.ID, sn.DeviceID),
		"size": sn.Size, "createdAt": sn.CreatedAt, "data": sn.Data,
	})
}

func (s *Server) handleDeleteSnapshot(w http.ResponseWriter, r *http.Request, a AuthInfo) {
	id := r.PathValue("id")
	err := s.db.Transaction(func(tx *gorm.DB) error {
		var sn Snapshot
		if err := tx.Where("id = ? AND user_id = ?", id, a.User.ID).First(&sn).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return &domainError{status: http.StatusNotFound, code: "snapshot_not_found", message: "snapshot not found"}
			}
			return err
		}
		if err := tx.Delete(&sn).Error; err != nil {
			return err
		}
		return tx.Model(&User{}).Where("id = ?", a.User.ID).UpdateColumn("used_bytes",
			gorm.Expr("CASE WHEN used_bytes - ? < 0 THEN 0 ELSE used_bytes - ? END", sn.Size, sn.Size)).Error
	})
	if err != nil {
		writeDomainError(w, err)
		return
	}
	s.hub.Notify(a.User.ID)
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

// ---------- inbox (send tab) ----------

func (s *Server) handleCreateInbox(w http.ResponseWriter, r *http.Request, a AuthInfo) {
	var req struct {
		To     string `json:"to"`
		Kind   string `json:"kind"`
		Data   string `json:"data"`
		TTLSec int64  `json:"ttlSec"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "bad_json", err.Error())
		return
	}
	if strings.TrimSpace(req.To) == "" {
		writeError(w, http.StatusBadRequest, "missing_target", "to device id is required")
		return
	}
	if !kindRe.MatchString(req.Kind) {
		writeError(w, http.StatusBadRequest, "invalid_kind", "kind must match [a-z][a-z0-9_]{1,31}")
		return
	}
	var target Device
	if err := s.db.Where("id = ? AND user_id = ?", req.To, a.User.ID).First(&target).Error; err != nil {
		writeError(w, http.StatusNotFound, "device_not_found", "target device not found")
		return
	}
	raw, err := base64.StdEncoding.DecodeString(strings.TrimSpace(req.Data))
	if err != nil || len(raw) == 0 {
		writeError(w, http.StatusBadRequest, "invalid_data", "data must be non-empty base64")
		return
	}
	if len(raw) > maxInboxBytes {
		writeError(w, http.StatusBadRequest, "message_too_large", "inbox data exceeds 1 MB")
		return
	}
	ttl := time.Duration(req.TTLSec) * time.Second
	if ttl <= 0 {
		ttl = 7 * 24 * time.Hour
	}
	if ttl > 30*24*time.Hour {
		ttl = 30 * 24 * time.Hour
	}
	now := s.now()
	item := InboxItem{
		ID: uuid.NewString(), UserID: a.User.ID, ToDevice: req.To, FromDevice: a.Device.ID,
		Kind: req.Kind, Data: strings.TrimSpace(req.Data), Size: len(raw), CreatedAt: now, ExpiresAt: now.Add(ttl),
	}
	err = s.db.Transaction(func(tx *gorm.DB) error {
		if err := s.checkQuota(tx, a.User.ID, int64(len(raw))); err != nil {
			return err
		}
		if err := tx.Create(&item).Error; err != nil {
			return err
		}
		return tx.Model(&User{}).Where("id = ?", a.User.ID).UpdateColumn("used_bytes", gorm.Expr("used_bytes + ?", len(raw))).Error
	})
	if err != nil {
		writeDomainError(w, err)
		return
	}
	s.hub.Notify(a.User.ID)
	writeJSON(w, http.StatusCreated, map[string]any{"id": item.ID, "expiresAt": item.ExpiresAt})
}

func (s *Server) handleListInbox(w http.ResponseWriter, r *http.Request, a AuthInfo) {
	now := s.now()
	_ = s.db.Where("expires_at < ?", now).Delete(&InboxItem{}).Error
	var items []InboxItem
	if err := s.db.Where("user_id = ? AND to_device = ? AND expires_at > ?", a.User.ID, a.Device.ID, now).
		Order("created_at asc").Find(&items).Error; err != nil {
		writeError(w, http.StatusInternalServerError, "db_error", "could not read inbox")
		return
	}
	names := map[string]string{}
	var devs []Device
	_ = s.db.Where("user_id = ?", a.User.ID).Find(&devs).Error
	for _, d := range devs {
		names[d.ID] = d.Name
	}
	out := make([]map[string]any, 0, len(items))
	for _, it := range items {
		out = append(out, map[string]any{
			"id": it.ID, "fromDevice": it.FromDevice, "fromDeviceName": names[it.FromDevice],
			"kind": it.Kind, "data": it.Data, "createdAt": it.CreatedAt, "expiresAt": it.ExpiresAt,
		})
	}
	writeJSON(w, http.StatusOK, map[string]any{"items": out})
}

func (s *Server) handleDeleteInbox(w http.ResponseWriter, r *http.Request, a AuthInfo) {
	id := r.PathValue("id")
	err := s.db.Transaction(func(tx *gorm.DB) error {
		var it InboxItem
		if err := tx.Where("id = ? AND user_id = ? AND to_device = ?", id, a.User.ID, a.Device.ID).First(&it).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return &domainError{status: http.StatusNotFound, code: "not_found", message: "inbox item not found"}
			}
			return err
		}
		if err := tx.Delete(&it).Error; err != nil {
			return err
		}
		return tx.Model(&User{}).Where("id = ?", a.User.ID).UpdateColumn("used_bytes",
			gorm.Expr("CASE WHEN used_bytes - ? < 0 THEN 0 ELSE used_bytes - ? END", it.Size, it.Size)).Error
	})
	if err != nil {
		writeDomainError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func parseUint(s string, def uint64) uint64 {
	if strings.TrimSpace(s) == "" {
		return def
	}
	n, err := strconv.ParseUint(strings.TrimSpace(s), 10, 64)
	if err != nil {
		return def
	}
	return n
}

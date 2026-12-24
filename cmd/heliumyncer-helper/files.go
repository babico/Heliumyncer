package main

import (
	"archive/zip"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	iofs "io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

// ---------- state-relative path validation ----------

// parseStateRelPath accepts exactly "<dir>/<safe basename>" where dir is
// "snapshots" or "staging". Any traversal, extra slash or backslash is
// rejected.
func parseStateRelPath(p string) (dir, base string, err error) {
	if p == "" || strings.ContainsAny(p, `\`) || strings.ContainsRune(p, 0) {
		return "", "", errors.New("invalid path")
	}
	parts := strings.Split(p, "/")
	if len(parts) != 2 {
		return "", "", errors.New("path must be <snapshots|staging>/<file>")
	}
	dir, base = parts[0], parts[1]
	if dir != "snapshots" && dir != "staging" {
		return "", "", errors.New("path must be under snapshots/ or staging/")
	}
	if !safeBaseRe.MatchString(base) || strings.Contains(base, "..") {
		return "", "", errors.New("invalid file name")
	}
	return dir, base, nil
}

// ---------- extension settings list/export ----------

type extInfo struct {
	ID    string `json:"id"`
	Bytes int64  `json:"bytes"`
	Files int    `json:"files"`
	Mtime int64  `json:"mtime"`
}

func actionExtList() map[string]any {
	p, err := resolvePaths()
	if err != nil {
		return errResp("config_error", err.Error())
	}
	if p.DataDir == "" {
		return errResp("no_data_dir", "Helium data directory not found; set dataDir in config.json")
	}
	base := filepath.Join(profileRoot(p.DataDir), "Local Extension Settings")
	list, err := listExtSettings(base)
	if err != nil {
		return errResp("io_error", err.Error())
	}
	return okResp(map[string]any{"extensions": list})
}

func listExtSettings(baseDir string) ([]extInfo, error) {
	out := []extInfo{}
	entries, err := os.ReadDir(baseDir)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return out, nil
		}
		return nil, err
	}
	for _, d := range entries {
		if !d.IsDir() {
			continue
		}
		info := extInfo{ID: d.Name()}
		if fi, err := d.Info(); err == nil {
			info.Mtime = fi.ModTime().UnixMilli()
		}
		extDir := filepath.Join(baseDir, d.Name())
		walkErr := filepath.WalkDir(extDir, func(path string, de iofs.DirEntry, err error) error {
			if err != nil {
				if de != nil && de.IsDir() {
					return iofs.SkipDir
				}
				return nil
			}
			if de.IsDir() {
				return nil
			}
			if !de.Type().IsRegular() {
				if fi, err := de.Info(); err != nil || !fi.Mode().IsRegular() {
					return nil
				}
			}
			fi, err := de.Info()
			if err != nil {
				return nil
			}
			info.Files++
			info.Bytes += fi.Size()
			if ms := fi.ModTime().UnixMilli(); ms > info.Mtime {
				info.Mtime = ms
			}
			return nil
		})
		if walkErr != nil {
			logf("list extension settings %s: %v", info.ID, walkErr)
		}
		out = append(out, info)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].ID < out[j].ID })
	return out, nil
}

func actionExtExport(id string) map[string]any {
	if err := validateExtID(id); err != nil {
		return errResp("bad_request", err.Error())
	}
	p, err := resolvePaths()
	if err != nil {
		return errResp("config_error", err.Error())
	}
	if p.DataDir == "" {
		return errResp("no_data_dir", "Helium data directory not found; set dataDir in config.json")
	}
	src := filepath.Join(profileRoot(p.DataDir), "Local Extension Settings", id)
	fi, err := os.Stat(src)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return errResp("not_found", "extension settings directory not found for "+id)
		}
		return errResp("io_error", err.Error())
	}
	if !fi.IsDir() {
		return errResp("not_found", "extension settings path is not a directory")
	}
	snapDir := filepath.Join(p.StateDir, "snapshots")
	if err := os.MkdirAll(snapDir, 0o700); err != nil {
		return errResp("io_error", err.Error())
	}
	finalPath := filepath.Join(snapDir, id+".zip")
	tmp, err := os.CreateTemp(snapDir, ".export-*.zip")
	if err != nil {
		return errResp("io_error", err.Error())
	}
	tmpName := tmp.Name()
	cleanup := func() {
		_ = tmp.Close()
		_ = os.Remove(tmpName)
	}
	zw := zip.NewWriter(tmp)
	walkErr := filepath.WalkDir(src, func(path string, d iofs.DirEntry, err error) error {
		if err != nil {
			logf("export walk %s: %v", path, err)
			if d != nil && d.IsDir() {
				return iofs.SkipDir
			}
			return nil
		}
		if d.IsDir() {
			return nil
		}
		if d.Name() == "LOCK" {
			return nil
		}
		if !d.Type().IsRegular() {
			if fi, err := d.Info(); err != nil || !fi.Mode().IsRegular() {
				return nil
			}
		}
		rel, err := filepath.Rel(src, path)
		if err != nil {
			return nil
		}
		name := filepath.ToSlash(rel)
		f, err := os.Open(path)
		if err != nil {
			// Skip files that cannot be read (if any) instead of failing the
			// whole export.
			logf("export skip unreadable %s: %v", name, err)
			return nil
		}
		hdr := &zip.FileHeader{Name: name, Method: zip.Deflate}
		if info, err := f.Stat(); err == nil {
			hdr.Modified = info.ModTime()
		}
		w, err := zw.CreateHeader(hdr)
		if err != nil {
			_ = f.Close()
			return err
		}
		_, copyErr := io.Copy(w, f)
		_ = f.Close()
		if copyErr != nil {
			return copyErr
		}
		return nil
	})
	if walkErr == nil {
		walkErr = zw.Close()
	} else {
		_ = zw.Close()
	}
	if walkErr != nil {
		cleanup()
		return errResp("io_error", walkErr.Error())
	}
	if err := tmp.Sync(); err != nil {
		cleanup()
		return errResp("io_error", err.Error())
	}
	if err := tmp.Close(); err != nil {
		_ = os.Remove(tmpName)
		return errResp("io_error", err.Error())
	}
	if err := os.Chmod(tmpName, 0o600); err != nil {
		_ = os.Remove(tmpName)
		return errResp("io_error", err.Error())
	}
	if err := os.Rename(tmpName, finalPath); err != nil {
		_ = os.Remove(tmpName)
		return errResp("io_error", err.Error())
	}
	outInfo, err := os.Stat(finalPath)
	if err != nil {
		return errResp("io_error", err.Error())
	}
	return okResp(map[string]any{
		"id":   id,
		"size": outInfo.Size(),
		"name": id + ".zip",
	})
}

// ---------- staging file read/write ----------

func actionFileRead(relPath string, offset int64, length int) map[string]any {
	dir, base, err := parseStateRelPath(relPath)
	if err != nil {
		return errResp("bad_request", err.Error())
	}
	if offset < 0 {
		return errResp("bad_request", "offset must be >= 0")
	}
	if length < 0 {
		return errResp("bad_request", "length must be >= 0")
	}
	if length > maxReadChunk {
		return errResp("bad_request", fmt.Sprintf("length exceeds maximum of %d bytes", maxReadChunk))
	}
	p, err := resolvePaths()
	if err != nil {
		return errResp("config_error", err.Error())
	}
	full := filepath.Join(p.StateDir, dir, base)
	f, err := os.Open(full)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return errResp("not_found", "file not found: "+relPath)
		}
		return errResp("io_error", err.Error())
	}
	defer f.Close()
	fi, err := f.Stat()
	if err != nil {
		return errResp("io_error", err.Error())
	}
	if fi.IsDir() {
		return errResp("bad_request", "path is a directory")
	}
	size := fi.Size()
	data := []byte{}
	if length > 0 && offset < size {
		buf := make([]byte, length)
		n, rerr := f.ReadAt(buf, offset)
		if rerr != nil && !errors.Is(rerr, io.EOF) {
			return errResp("io_error", rerr.Error())
		}
		data = buf[:n]
	}
	eof := offset+int64(len(data)) >= size
	return okResp(map[string]any{
		"base64": base64.StdEncoding.EncodeToString(data),
		"size":   size,
		"eof":    eof,
	})
}

func actionFileWrite(relPath string, offset int64, b64 string) map[string]any {
	dir, base, err := parseStateRelPath(relPath)
	if err != nil {
		return errResp("bad_request", err.Error())
	}
	if dir != "staging" {
		return errResp("bad_request", "file.write path must be under staging/")
	}
	if offset < 0 {
		return errResp("bad_request", "offset must be >= 0")
	}
	data, err := base64.StdEncoding.DecodeString(b64)
	if err != nil {
		return errResp("bad_request", "invalid base64: "+err.Error())
	}
	p, err := resolvePaths()
	if err != nil {
		return errResp("config_error", err.Error())
	}
	stagingDir := filepath.Join(p.StateDir, "staging")
	if err := os.MkdirAll(stagingDir, 0o700); err != nil {
		return errResp("io_error", err.Error())
	}
	full := filepath.Join(stagingDir, base)
	if offset == 0 {
		f, err := os.OpenFile(full, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o600)
		if err != nil {
			return errResp("io_error", err.Error())
		}
		if len(data) > 0 {
			if _, err := f.Write(data); err != nil {
				_ = f.Close()
				return errResp("io_error", err.Error())
			}
		}
		if err := f.Close(); err != nil {
			return errResp("io_error", err.Error())
		}
	} else {
		f, err := os.OpenFile(full, os.O_WRONLY, 0o600)
		if err != nil {
			if errors.Is(err, os.ErrNotExist) {
				return errResp("not_found", "file not found: "+relPath)
			}
			return errResp("io_error", err.Error())
		}
		if len(data) > 0 {
			if _, err := f.WriteAt(data, offset); err != nil {
				_ = f.Close()
				return errResp("io_error", err.Error())
			}
		}
		if err := f.Close(); err != nil {
			return errResp("io_error", err.Error())
		}
	}
	fi, err := os.Stat(full)
	if err != nil {
		return errResp("io_error", err.Error())
	}
	return okResp(map[string]any{"size": fi.Size()})
}

// ---------- extension staging ----------

func actionExtStage(id string) map[string]any {
	if err := validateExtID(id); err != nil {
		return errResp("bad_request", err.Error())
	}
	p, err := resolvePaths()
	if err != nil {
		return errResp("config_error", err.Error())
	}
	if p.DataDir == "" {
		return errResp("no_data_dir", "Helium data directory not found; set dataDir in config.json")
	}
	src := filepath.Join(p.StateDir, "staging", id+".zip")
	fi, err := os.Stat(src)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			return errResp("not_found", "staged archive not found: staging/"+id+".zip")
		}
		return errResp("io_error", err.Error())
	}
	if fi.IsDir() {
		return errResp("not_found", "staged archive is a directory")
	}
	pendingDir := filepath.Join(p.StateDir, "pending")
	if err := os.MkdirAll(pendingDir, 0o700); err != nil {
		return errResp("io_error", err.Error())
	}
	dst := filepath.Join(pendingDir, "ext-"+id+".zip")
	if err := moveFile(src, dst); err != nil {
		return errResp("io_error", err.Error())
	}
	if err := spawnWatcherFunc(p.StateDir, p.DataDir); err != nil {
		return errResp("watcher_error", "spawn watcher: "+err.Error())
	}
	return okResp(map[string]any{"staged": true})
}

func moveFile(src, dst string) error {
	_ = os.Remove(dst)
	if err := os.Rename(src, dst); err == nil {
		return nil
	}
	if err := copyFile(src, dst, 0o600); err != nil {
		return err
	}
	return os.Remove(src)
}

func copyFile(src, dst string, mode os.FileMode) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(dst, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, mode)
	if err != nil {
		return err
	}
	if _, err := io.Copy(out, in); err != nil {
		_ = out.Close()
		return err
	}
	return out.Close()
}

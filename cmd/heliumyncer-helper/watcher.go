package main

import (
	"archive/zip"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	iofs "io/fs"
	"math"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"strings"
	"time"
)

// spawnWatcherFunc is overridable in tests so staging actions do not spawn
// detached helper processes from the test binary.
var spawnWatcherFunc = spawnWatcher

// spawnWatcher starts a detached helper process that waits for Helium to exit
// and then applies all pending changes.
func spawnWatcher(stateDir, dataDir string) error {
	if err := os.MkdirAll(stateDir, 0o700); err != nil {
		return err
	}
	exe, err := os.Executable()
	if err != nil {
		return err
	}
	cmd := exec.Command(exe, "watch", "--state", stateDir, "--data", dataDir)
	cmd.Stdin = nil
	cmd.Stdout = nil
	logPath := filepath.Join(stateDir, "watcher.log")
	if lf, err := os.OpenFile(logPath, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o600); err == nil {
		cmd.Stderr = lf
		defer lf.Close()
	}
	configureDetach(cmd)
	if err := cmd.Start(); err != nil {
		return err
	}
	go func() { _ = cmd.Wait() }()
	return nil
}

func runWatcher(args []string) int {
	flagSet := flag.NewFlagSet("watch", flag.ContinueOnError)
	flagSet.SetOutput(os.Stderr)
	stateFlag := flagSet.String("state", "", "state directory")
	dataFlag := flagSet.String("data", "", "Helium user data directory")
	if err := flagSet.Parse(args); err != nil {
		return 2
	}
	stateDir := strings.TrimSpace(*stateFlag)
	dataDir := strings.TrimSpace(*dataFlag)
	if stateDir == "" || dataDir == "" {
		p, err := resolvePaths()
		if err != nil {
			logf("watch: resolve config: %v", err)
			if stateDir == "" {
				return 1
			}
		} else {
			if stateDir == "" {
				stateDir = p.StateDir
			}
			if dataDir == "" {
				dataDir = p.DataDir
			}
		}
	}
	if stateDir == "" {
		logf("watch: missing state directory")
		return 1
	}
	release, ok := acquireWatcherLock(stateDir)
	if !ok {
		logf("watch: another watcher is already active")
		return 0
	}
	defer release()

	deadline := time.Now().Add(12 * time.Hour)
	logf("watch: started state=%s data=%s", stateDir, dataDir)
	for {
		if !hasPending(stateDir) {
			logf("watch: no pending changes, exiting")
			return 0
		}
		if !browserRunning(dataDir) {
			applyPending(stateDir, dataDir)
			if !hasPending(stateDir) {
				logf("watch: applied all pending changes, exiting")
				return 0
			}
		}
		if time.Now().After(deadline) {
			logf("watch: timed out after 12h, leaving pending changes")
			return 0
		}
		time.Sleep(time.Second)
	}
}

func applyPending(stateDir, dataDir string) {
	profileDir := profileRoot(dataDir)
	pendingPrefs := filepath.Join(stateDir, "pending", "prefs.json")
	if fi, err := os.Stat(pendingPrefs); err == nil && fi.Mode().IsRegular() {
		if err := applyPendingPrefs(pendingPrefs, profileDir); err != nil {
			logf("apply prefs: %v", err)
		} else {
			logf("applied staged preferences")
		}
	}
	_, ids := pendingState(stateDir)
	for _, id := range ids {
		pendingZip := filepath.Join(stateDir, "pending", "ext-"+id+".zip")
		if err := applyPendingExtension(stateDir, profileDir, id, pendingZip); err != nil {
			logf("apply extension %s: %v", id, err)
		} else {
			logf("applied staged extension settings %s", id)
		}
	}
}

func applyPendingPrefs(pendingPath, profileDir string) error {
	if profileDir == "" {
		return errors.New("Helium data directory not configured")
	}
	patchBytes, err := os.ReadFile(pendingPath)
	if err != nil {
		return err
	}
	var patch prefsPatch
	if err := json.Unmarshal(patchBytes, &patch); err != nil {
		return fmt.Errorf("parse pending prefs: %w", err)
	}
	prefsPath := filepath.Join(profileDir, "Preferences")
	m, err := readPrefsFile(prefsPath)
	if err != nil {
		return err
	}
	if patch.Homepage != nil {
		m["homepage"] = *patch.Homepage
	}
	if patch.HomepageIsNewTab != nil {
		m["homepage_is_newtabpage"] = *patch.HomepageIsNewTab
	}
	if patch.ShowHomeButton != nil {
		bm := ensureMap(m, "browser")
		bm["show_home_button"] = *patch.ShowHomeButton
	}
	if patch.RestoreOnStartup != nil {
		sm := ensureMap(m, "session")
		v := *patch.RestoreOnStartup
		if v == math.Trunc(v) {
			sm["restore_on_startup"] = int64(v)
		} else {
			sm["restore_on_startup"] = v
		}
	}
	if patch.StartupURLs != nil {
		sm := ensureMap(m, "session")
		urls := make([]string, len(*patch.StartupURLs))
		copy(urls, *patch.StartupURLs)
		sm["startup_urls"] = urls
	}
	if patch.DownloadDir != nil {
		dm := ensureMap(m, "download")
		dm["default_directory"] = *patch.DownloadDir
	}
	if patch.PromptForDownload != nil {
		dm := ensureMap(m, "download")
		dm["prompt_for_download"] = *patch.PromptForDownload
	}
	out, err := json.Marshal(m)
	if err != nil {
		return err
	}
	if err := writeFileAtomic(prefsPath, out, 0o600); err != nil {
		return err
	}
	if err := os.Remove(pendingPath); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}

func applyPendingExtension(stateDir, profileDir, id, pendingZip string) error {
	if profileDir == "" {
		return errors.New("Helium data directory not configured")
	}
	target := filepath.Join(profileDir, "Local Extension Settings", id)
	if err := os.MkdirAll(filepath.Dir(target), 0o700); err != nil {
		return err
	}
	// Extract into a sibling temp directory first so a broken archive never
	// leaves the live extension directory half-written.
	tmpDir, err := os.MkdirTemp(filepath.Dir(target), "."+id+".restore-*")
	if err != nil {
		return err
	}
	tmpCleanup := true
	defer func() {
		if tmpCleanup {
			_ = os.RemoveAll(tmpDir)
		}
	}()
	if err := extractZip(pendingZip, tmpDir); err != nil {
		return err
	}
	if _, err := os.Stat(target); err == nil {
		backupRoot := filepath.Join(stateDir, "backup")
		if err := os.MkdirAll(backupRoot, 0o700); err != nil {
			return err
		}
		backupDest := filepath.Join(backupRoot, id+"-"+time.Now().UTC().Format("20060102-150405"))
		if _, err := os.Stat(backupDest); err == nil {
			backupDest = filepath.Join(backupRoot, id+"-"+time.Now().UTC().Format("20060102-150405.000"))
		}
		if err := copyTree(target, backupDest); err != nil {
			return fmt.Errorf("backup existing settings: %w", err)
		}
		logf("backed up %s -> %s", target, backupDest)
		if err := os.RemoveAll(target); err != nil {
			return err
		}
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	if err := os.Rename(tmpDir, target); err != nil {
		return err
	}
	tmpCleanup = false
	if err := os.Remove(pendingZip); err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	return nil
}

func copyTree(src, dst string) error {
	info, err := os.Stat(src)
	if err != nil {
		return err
	}
	if !info.IsDir() {
		return copyFile(src, dst, info.Mode().Perm())
	}
	return filepath.WalkDir(src, func(p string, d iofs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel, err := filepath.Rel(src, p)
		if err != nil {
			return err
		}
		dest := filepath.Join(dst, rel)
		if d.IsDir() {
			mode := iofs.FileMode(0o700)
			if fi, err := d.Info(); err == nil {
				mode = fi.Mode().Perm()
			}
			return os.MkdirAll(dest, mode)
		}
		if d.Type().IsRegular() {
			fi, err := d.Info()
			if err != nil {
				return err
			}
			return copyFile(p, dest, fi.Mode().Perm())
		}
		return nil
	})
}

func safeZipName(name string) (string, error) {
	n := strings.ReplaceAll(name, `\`, "/")
	if n == "" {
		return "", errors.New("empty name")
	}
	if strings.ContainsRune(n, 0) {
		return "", errors.New("NUL in name")
	}
	if strings.HasPrefix(n, "/") {
		return "", errors.New("absolute path")
	}
	for _, seg := range strings.Split(n, "/") {
		if seg == ".." {
			return "", errors.New("parent traversal")
		}
		if strings.Contains(seg, ":") {
			return "", errors.New("colon in name")
		}
	}
	clean := path.Clean(n)
	if clean == "." || clean == ".." || strings.HasPrefix(clean, "../") || strings.HasPrefix(clean, "/") {
		return "", errors.New("bad path")
	}
	return clean, nil
}

func extractZip(zipPath, destDir string) error {
	zr, err := zip.OpenReader(zipPath)
	if err != nil {
		return fmt.Errorf("open zip: %w", err)
	}
	defer zr.Close()
	for _, f := range zr.File {
		clean, err := safeZipName(f.Name)
		if err != nil {
			logf("skip unsafe zip entry %q: %v", f.Name, err)
			continue
		}
		target := filepath.Join(destDir, filepath.FromSlash(clean))
		rel, err := filepath.Rel(destDir, target)
		if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(os.PathSeparator)) || filepath.IsAbs(rel) {
			logf("skip unsafe zip entry %q", f.Name)
			continue
		}
		if f.FileInfo().IsDir() || strings.HasSuffix(f.Name, "/") {
			if err := os.MkdirAll(target, 0o700); err != nil {
				return err
			}
			continue
		}
		if err := os.MkdirAll(filepath.Dir(target), 0o700); err != nil {
			return err
		}
		rc, err := f.Open()
		if err != nil {
			return fmt.Errorf("open zip entry %s: %w", f.Name, err)
		}
		mode := f.Mode().Perm()
		if mode == 0 {
			mode = 0o600
		}
		out, err := os.OpenFile(target, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, mode)
		if err != nil {
			_ = rc.Close()
			return err
		}
		_, cerr := io.Copy(out, rc)
		closeErr := out.Close()
		_ = rc.Close()
		if cerr != nil {
			return cerr
		}
		if closeErr != nil {
			return closeErr
		}
	}
	return nil
}

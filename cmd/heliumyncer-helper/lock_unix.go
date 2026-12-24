//go:build !windows

package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
)

// browserRunning reports whether Helium appears to be running for dataDir.
// On POSIX a present SingletonLock (possibly a dangling symlink) or lockfile
// is treated as running.
func browserRunning(dataDir string) bool {
	if dataDir == "" {
		return false
	}
	if _, err := os.Lstat(filepath.Join(dataDir, "SingletonLock")); err == nil {
		return true
	}
	if _, err := os.Stat(filepath.Join(dataDir, "lockfile")); err == nil {
		return true
	}
	return false
}

func configureDetach(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true}
}

// acquireWatcherLock takes an exclusive, non-blocking flock on
// <stateDir>/watch.lock so only one watcher applies pending changes.
func acquireWatcherLock(stateDir string) (func(), bool) {
	if err := os.MkdirAll(stateDir, 0o700); err != nil {
		return func() {}, true
	}
	lockPath := filepath.Join(stateDir, "watch.lock")
	f, err := os.OpenFile(lockPath, os.O_CREATE|os.O_RDWR, 0o600)
	if err != nil {
		return func() {}, true
	}
	if err := syscall.Flock(int(f.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		_ = f.Close()
		return nil, false
	}
	return func() {
		_ = syscall.Flock(int(f.Fd()), syscall.LOCK_UN)
		_ = f.Close()
	}, true
}

//go:build windows

package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
)

const (
	detachedProcess = 0x00000008
	createNoWindow  = 0x08000000
)

// browserRunning reports whether Helium appears to be running for dataDir.
//
// Windows Helium holds an exclusive lock on <dataDir>/lockfile while running;
// a stale unlocked lockfile means the browser is not running. A present
// SingletonLock is also treated as running.
func browserRunning(dataDir string) bool {
	if dataDir == "" {
		return false
	}
	if _, err := os.Lstat(filepath.Join(dataDir, "SingletonLock")); err == nil {
		return true
	}
	lockPath := filepath.Join(dataDir, "lockfile")
	if _, err := os.Stat(lockPath); err != nil {
		return false
	}
	p, err := syscall.UTF16PtrFromString(lockPath)
	if err != nil {
		return true
	}
	h, err := syscall.CreateFile(p,
		syscall.GENERIC_READ|syscall.GENERIC_WRITE,
		0, // no sharing: fails while Helium holds the file
		nil,
		syscall.OPEN_EXISTING,
		syscall.FILE_ATTRIBUTE_NORMAL,
		0,
	)
	if err != nil {
		return true
	}
	_ = syscall.CloseHandle(h)
	return false
}

func configureDetach(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{
		CreationFlags: detachedProcess | createNoWindow,
		HideWindow:    true,
	}
}

// acquireWatcherLock takes an exclusive, non-blocking lock on
// <stateDir>/watch.lock so only one watcher applies pending changes.
func acquireWatcherLock(stateDir string) (func(), bool) {
	if err := os.MkdirAll(stateDir, 0o700); err != nil {
		return func() {}, true
	}
	lockPath := filepath.Join(stateDir, "watch.lock")
	p, err := syscall.UTF16PtrFromString(lockPath)
	if err != nil {
		return nil, false
	}
	h, err := syscall.CreateFile(p,
		syscall.GENERIC_READ|syscall.GENERIC_WRITE,
		0,
		nil,
		syscall.OPEN_ALWAYS,
		syscall.FILE_ATTRIBUTE_NORMAL,
		0,
	)
	if err != nil {
		return nil, false
	}
	return func() { _ = syscall.CloseHandle(h) }, true
}

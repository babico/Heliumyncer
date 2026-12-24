package server

import (
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

// helperTargets is the allowlist of helper binaries the server may serve.
var helperTargets = map[string]bool{
	"windows-amd64": true,
	"windows-arm64": true,
	"linux-amd64":   true,
	"linux-arm64":   true,
	"darwin-amd64":  true,
	"darwin-arm64":  true,
}

func helperFileName(target string) string {
	name := "heliumyncer-helper-" + target
	if strings.HasPrefix(target, "windows-") {
		name += ".exe"
	}
	return name
}

func helpersDir() string {
	if v := strings.TrimSpace(os.Getenv("HELIUM_SYNCER_HELPERS_DIR")); v != "" {
		return v
	}
	return "/helpers"
}

// handleHelperDownload serves the prebuilt native helper binary for a target
// (e.g. windows-amd64, linux-arm64) from the helpers directory.
func (s *Server) handleHelperDownload(w http.ResponseWriter, r *http.Request) {
	target := r.PathValue("target")
	if !helperTargets[target] {
		writeError(w, http.StatusNotFound, "helper_not_found", fmt.Sprintf("unknown helper target %q", target))
		return
	}
	name := helperFileName(target)
	full := filepath.Join(helpersDir(), name)
	fi, err := os.Stat(full)
	if err != nil || !fi.Mode().IsRegular() {
		writeError(w, http.StatusNotFound, "helper_not_found", "helper binary not available for "+target)
		return
	}
	f, err := os.Open(full)
	if err != nil {
		writeError(w, http.StatusNotFound, "helper_not_found", "helper binary not available for "+target)
		return
	}
	defer f.Close()
	w.Header().Set("Content-Type", "application/octet-stream")
	w.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="%s"`, name))
	http.ServeContent(w, r, name, fi.ModTime(), f)
}

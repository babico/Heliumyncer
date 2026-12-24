// Package assets embeds the Heliumyncer browser extension so the server is
// a single self-contained binary / container image.
package assets

import "embed"

// ExtensionFiles holds the unpacked browser extension source tree.
//
//go:embed all:extension
var ExtensionFiles embed.FS

// TweakPS1 and TweakSH are served so devices can fetch the Helium tweak
// directly from the server.
//
//go:embed scripts/tweak.ps1
var TweakPS1 []byte

//go:embed scripts/tweak.sh
var TweakSH []byte

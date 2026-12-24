SHELL := /bin/sh
VERSION ?= 0.1.0
BIN := bin/helium-syncer

.PHONY: build test vet fmt run docker-build docker-up docker-down extension-test pq-vendor

build:
	mkdir -p bin
	CGO_ENABLED=0 go build -trimpath -ldflags "-s -w -X heliumyncer/internal/server.Version=$(VERSION)" -o $(BIN) ./cmd/helium-syncer

test:
	go test ./...

vet:
	go vet ./...

fmt:
	gofmt -w $$(find . -name '*.go' -not -path './tools/*')

run: build
	$(BIN) serve --addr 127.0.0.1:8799 --data ./data --public-url http://127.0.0.1:8799

docker-build:
	docker build --build-arg VERSION=$(VERSION) -t helium-syncer:local .

docker-up:
	docker compose up -d --build

docker-down:
	docker compose down

extension-test:
	node extension/tests/crypto.test.mjs
	node extension/tests/bookmarks.test.mjs

pq-vendor:
	node tools/pq-vendor/node_modules/esbuild/bin/esbuild tools/pq-vendor/entry.js --bundle --format=esm --target=chrome116 --minify --legal-comments=inline --outfile=extension/lib/pq.js

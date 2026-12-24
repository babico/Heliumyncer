# syntax=docker/dockerfile:1

FROM golang:1.26-alpine AS build
WORKDIR /src
RUN apk add --no-cache ca-certificates
COPY go.mod go.sum ./
RUN go mod download
COPY . .
ARG VERSION=0.2.0
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags "-s -w -X heliumyncer/internal/server.Version=${VERSION}" -o /out/helium-syncer ./cmd/helium-syncer \
 && mkdir -p /out/data /out/helpers \
 && for target in windows-amd64 windows-arm64 linux-amd64 linux-arm64 darwin-amd64 darwin-arm64; do \
      os="${target%%-*}"; \
      arch="${target##*-}"; \
      out="/out/helpers/heliumyncer-helper-${target}"; \
      if [ "$os" = "windows" ]; then out="${out}.exe"; fi; \
      echo "building helper ${target}" \
      && CGO_ENABLED=0 GOOS="$os" GOARCH="$arch" go build -trimpath -ldflags "-s -w" -o "$out" ./cmd/heliumyncer-helper || exit 1; \
    done

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/helium-syncer /helium-syncer
COPY --from=build --chown=nonroot:nonroot /out/data /data
COPY --from=build --chown=nonroot:nonroot /out/helpers /helpers
ENV HELIUM_SYNCER_DATA=/data \
    HELIUM_SYNCER_ADDR=:8080
VOLUME /data
EXPOSE 8080
USER nonroot:nonroot
ENTRYPOINT ["/helium-syncer"]
CMD ["serve"]

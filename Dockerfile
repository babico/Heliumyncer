# syntax=docker/dockerfile:1

FROM golang:1.26-alpine AS build
WORKDIR /src
RUN apk add --no-cache ca-certificates
COPY go.mod go.sum ./
RUN go mod download
COPY . .
ARG VERSION=0.1.0
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags "-s -w -X heliumyncer/internal/server.Version=${VERSION}" -o /out/helium-syncer ./cmd/helium-syncer \
 && mkdir -p /out/data

FROM gcr.io/distroless/static-debian12:nonroot
COPY --from=build /out/helium-syncer /helium-syncer
COPY --from=build --chown=nonroot:nonroot /out/data /data
ENV HELIUM_SYNCER_DATA=/data \
    HELIUM_SYNCER_ADDR=:8080
VOLUME /data
EXPOSE 8080
USER nonroot:nonroot
ENTRYPOINT ["/helium-syncer"]
CMD ["serve"]

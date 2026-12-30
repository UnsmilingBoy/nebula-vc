# syntax=docker/dockerfile:1
FROM golang:1.27-alpine AS build
WORKDIR /src

RUN apk add --no-cache git ca-certificates
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/nebula-api ./cmd/api

FROM alpine:3.21
RUN apk add --no-cache ca-certificates tzdata wget ffmpeg yt-dlp \
    && addgroup -S nebula && adduser -S -G nebula -u 10001 nebula \
    && mkdir -p /data/uploads /data/mp3 && chown -R nebula:nebula /data

WORKDIR /app
COPY --from=build /out/nebula-api /usr/local/bin/nebula-api
USER nebula
EXPOSE 8080

HEALTHCHECK --interval=10s --timeout=3s --start-period=15s --retries=5 \
    CMD wget -qO- http://127.0.0.1:8080/health || exit 1

ENTRYPOINT ["/usr/local/bin/nebula-api"]

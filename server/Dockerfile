# syntax=docker/dockerfile:1
FROM golang:1.27-alpine AS build
WORKDIR /src

RUN apk add --no-cache git ca-certificates
COPY go.mod go.sum ./
RUN go mod download
COPY . .
RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /out/nebula-api ./cmd/api

FROM alpine:3.21
# Official yt-dlp standalone build + QuickJS-ng (for YouTube JS challenges) instead of
# Alpine's often-outdated yt-dlp package, plus ffmpeg for MP3 conversion.
ARG TARGETARCH=amd64
RUN apk add --no-cache ca-certificates tzdata wget curl ffmpeg \
    && case "${TARGETARCH}" in \
         amd64) YT=yt-dlp_linux; QJS=qjs-linux-x86_64 ;; \
         arm64) YT=yt-dlp_linux_aarch64; QJS=qjs-linux-aarch64 ;; \
         *) echo "unsupported architecture: ${TARGETARCH}" >&2; exit 1 ;; \
       esac \
    && curl -fsSL --retry 3 -o /usr/local/bin/yt-dlp "https://github.com/yt-dlp/yt-dlp/releases/latest/download/${YT}" \
    && curl -fsSL --retry 3 -o /usr/local/bin/qjs "https://github.com/quickjs-ng/quickjs/releases/download/v0.19.0/${QJS}" \
    && chmod 0755 /usr/local/bin/yt-dlp /usr/local/bin/qjs \
    && addgroup -S nebula && adduser -S -G nebula -u 10001 nebula \
    && mkdir -p /data/uploads /data/mp3 && chown -R nebula:nebula /data

WORKDIR /app
COPY --from=build /out/nebula-api /usr/local/bin/nebula-api
ENV YT_DLP_PATH=/usr/local/bin/yt-dlp \
    QJS_PATH=/usr/local/bin/qjs \
    FFMPEG_PATH=/usr/bin/ffmpeg \
    MP3_CACHE_DIR=/data/mp3
USER nebula
EXPOSE 8080

HEALTHCHECK --interval=10s --timeout=3s --start-period=15s --retries=5 \
    CMD wget -qO- http://127.0.0.1:8080/health || exit 1

ENTRYPOINT ["/usr/local/bin/nebula-api"]

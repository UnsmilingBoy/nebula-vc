SHELL := /usr/bin/env bash

.PHONY: docker-up docker-down docker-logs test devstack server web-dev web-build desktop-build verify

docker-up:
	docker compose up -d --build

docker-down:
	docker compose down

docker-logs:
	docker compose logs -f server bot livekit

test:
	cd server && go build ./... && go test ./...
	cd client && npm run typecheck && npm test && npm run build

devstack:
	cd server && go run -tags devstack ./cmd/devstack

server:
	cd server && go run ./cmd/api

web-dev:
	cd client && npm run dev

web-build:
	cd client && npm run build

desktop-build:
	cd client && npm install && npm run build:wails
	cd desktop && wails build -s

verify: test
	docker compose config -q

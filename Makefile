.PHONY: web build test vet test-int e2e

web:
	cd web && npm ci && npm run build

build: web
	go build -o bin/gremlin-viewer ./cmd/gremlin-viewer

test:
	go test ./...
	cd web && npm test -- --run

vet:
	go vet ./...

test-int:
	docker compose -f docker-compose.test.yml up -d
	go test -count=1 -tags integration ./internal/integration/...

e2e: build
	docker compose -f docker-compose.test.yml up -d
	go test -count=1 -tags integration -run TestSeedFixture ./internal/integration
	cd web && npx playwright test

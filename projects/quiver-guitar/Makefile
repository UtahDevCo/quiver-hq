.PHONY: all build web go test run clean

GO ?= go
NPM ?= npm

all: build

web:
	cd web && $(NPM) run build
	rm -rf internal/webembed/dist
	mkdir -p internal/webembed/dist
	cp -R web/dist/. internal/webembed/dist/

go:
	mkdir -p bin
	CGO_ENABLED=0 $(GO) build -ldflags="-s -w" -o bin/quiver-guitar ./cmd/quiver-guitar
	CGO_ENABLED=0 $(GO) build -ldflags="-s -w" -o bin/melbay-import ./cmd/melbay-import

build: web go

test:
	CGO_ENABLED=0 $(GO) test -v ./...
	cd web && $(NPM) test

run: build
	./bin/quiver-guitar --mode=local --port=8080 --data-dir=./data

clean:
	rm -rf bin web/dist internal/webembed/dist
	mkdir -p internal/webembed/dist
	printf '<!doctype html><html><body>Run make build</body></html>\n' > internal/webembed/dist/index.html

# Multi-stage Dockerfile for Quiver Guitar SaaS API (Cloud Run)
FROM golang:1.26-bookworm AS builder

WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download

COPY cmd/ ./cmd/
COPY internal/ ./internal/

# Ensure webembed/dist exists even if building API-only container
RUN mkdir -p internal/webembed/dist && \
    test -f internal/webembed/dist/index.html || echo '<!doctype html><html><body>Quiver Guitar API</body></html>' > internal/webembed/dist/index.html

RUN CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -ldflags="-s -w" -o /out/quiver-guitar ./cmd/quiver-guitar

FROM debian:bookworm-slim

RUN apt-get update && \
    apt-get install -y --no-install-recommends ca-certificates poppler-utils && \
    rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY --from=builder /out/quiver-guitar /app/quiver-guitar

ENV PORT=8080
ENV FIREBASE_PROJECT_ID=quiver-guitar
ENV GCS_MEDIA_BUCKET=quiver-guitar-media

EXPOSE 8080

ENTRYPOINT ["/app/quiver-guitar", "--mode=saas", "--data-dir=/tmp/quiver-data"]

FROM node:24-alpine AS web
WORKDIR /src/web
COPY web/package.json web/package-lock.json ./
RUN npm ci
COPY web/ ./
RUN npm run build

FROM golang:1.25-alpine AS build
WORKDIR /src
COPY go.mod go.sum ./
RUN go mod download
COPY . .
COPY --from=web /src/web/dist ./web/dist
RUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/gremlin-viewer ./cmd/gremlin-viewer

FROM alpine:3.20
RUN adduser -D -u 10001 viewer
USER viewer
COPY --from=build /out/gremlin-viewer /usr/local/bin/gremlin-viewer
EXPOSE 8765
# The server binds loopback only; run the container with --network host.
ENTRYPOINT ["gremlin-viewer", "--addr", "127.0.0.1:8765"]

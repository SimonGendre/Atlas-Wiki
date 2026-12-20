# Stage 1: Build React + TypeScript + Vite SPA
FROM node:22-alpine AS frontend-builder
WORKDIR /workspace/src/front

COPY src/front/package.json src/front/package-lock.json ./
RUN npm ci

COPY src/front ./
# Vite outputs directly to ../api/webdist (/workspace/src/api/webdist)
RUN npm run build

# Stage 2: Build static Go binary with embedded frontend & SQLite (pure Go, CGO_ENABLED=0)
FROM golang:1.25-alpine AS backend-builder
WORKDIR /workspace/src

COPY src/go.mod src/go.sum* ./
RUN go mod download

COPY src/db ./db
COPY src/api ./api
COPY --from=frontend-builder /workspace/src/api/webdist ./api/webdist

RUN CGO_ENABLED=0 GOOS=linux go build -trimpath -ldflags="-s -w" -o /atlas-wiki ./api/cmd/server

# Stage 3: Minimal runtime image
FROM alpine:3.21
RUN apk add --no-cache ca-certificates tzdata
WORKDIR /app

COPY --from=backend-builder /atlas-wiki /usr/local/bin/atlas-wiki

ENV DATA_DIR=/data
ENV PORT=8080
VOLUME ["/data"]
EXPOSE 8080

ENTRYPOINT ["/usr/local/bin/atlas-wiki"]

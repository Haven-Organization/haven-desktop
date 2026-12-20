# syntax=docker.io/docker/dockerfile:1
# Haven's web app, served by nginx. See docs/docker.md.
#
# Based on Element Web's image (element-web/apps/web/Dockerfile), but built from the root of this
# repository, as Haven's own code is outside element-web/.
#
#   docker build -t haven-web .
#
# The release workflow passes the web app it already built in place of the `webapp` stage, with
# --build-context webapp=<folder>, so nothing is compiled a second time.

FROM --platform=$BUILDPLATFORM ghcr.io/pnpm/pnpm:12.28.0@sha256:197e2c8e9860be69d4ce0f7dd1bc856673f1fa5419da3df474049daf2d74d024 AS pnpm

# The web app is the same for every platform, so it's built on the machine's own.
FROM --platform=$BUILDPLATFORM node:26.15.1-trixie@sha256:92161bd46fb90ae229ff170d73c37f231bb152f52d2264b72b8ac5d00c760f21 AS builder

COPY --from=pnpm /opt/pnpm /opt/pnpm
RUN ln -s /opt/pnpm/pnpm /usr/local/bin/pnpm

# The same options as the release builds (.github/workflows/release.yml). See docs/building.md.
ARG HAVEN_RUFFLE=0.7.1
ARG HAVEN_BRIDGE_WIDGETS=
ENV CI=true \
    COREPACK_ENABLE_STRICT=0 \
    PNPM_CONFIG_PM_ON_FAIL=ignore \
    npm_config_pm_on_fail=ignore \
    HAVEN_INCLUDE_OLD_ROOM_LIST=1

WORKDIR /src
COPY --exclude=.git --exclude=Dockerfile --exclude=docker . /src
RUN ./scripts/setup.sh

# The version comes from git's history.
RUN --mount=type=bind,source=.git,target=/src/.git \
    cd element-web/apps/web && pnpm run dist && rm -rf dist

FROM scratch AS webapp
COPY --from=builder /src/element-web/apps/web/webapp /

FROM nginx/nginx-unprivileged:alpine-slim@sha256:9a8911e851d2d43483d4972312b9b46da6f05afb5ac5d28e77ddcf0710d829dc AS haven-web

LABEL org.opencontainers.image.title="Haven" \
      org.opencontainers.image.description="Haven's web app, a Matrix client based on Element Web" \
      org.opencontainers.image.source="https://github.com/Haven-Organization/haven-desktop"

USER root

# Element's module script uses jq, and sponge from moreutils
RUN apk add --no-cache jq moreutils

COPY --from=webapp / /app/

# The sample config, with verification skippable as in Haven's other official builds
RUN jq '.force_verification = false' /app/config.sample.json > /app/config.json \
    && rm -rf /usr/share/nginx/html \
    && ln -s /app /usr/share/nginx/html

# nginx's own entrypoint fills in the templates and runs what's in docker-entrypoint.d
COPY docker/nginx-templates/ /etc/nginx/templates/
COPY --chmod=755 docker/docker-entrypoint.d/ /docker-entrypoint.d/
COPY --chmod=755 element-web/apps/web/docker/docker-entrypoint.d/18-load-element-modules.sh /docker-entrypoint.d/

USER nginx

EXPOSE 80

HEALTHCHECK --start-period=5s CMD wget -q --spider "http://localhost:${HAVEN_WEB_PORT:-${ELEMENT_WEB_PORT:-80}}/config.json"

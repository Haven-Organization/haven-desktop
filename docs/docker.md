# Docker

The web version of Haven is available as a Docker image, for x64 and arm64:

```
docker run -p 8080:80 ghcr.io/haven-organization/haven-web
```

Then open <http://localhost:8080>. `latest` is the newest version; each version also has its own tag,
such as `0.14.0`.

Browsers only allow encryption on `https://` sites and `localhost`, so to use Haven from anywhere
else, put the container behind a reverse proxy that handles HTTPS.

## Configuration

The image comes with the
[sample config](../element-web/apps/web/config.sample.json), which signs in to matrix.org by default.
To use your own, mount it over `/app/config.json`:

```
docker run -p 8080:80 -v ./config.json:/app/config.json:ro ghcr.io/haven-organization/haven-web
```

Or with Docker Compose:

```yaml
services:
    haven:
        image: ghcr.io/haven-organization/haven-web:latest
        restart: unless-stopped
        ports:
            - "8080:80"
        volumes:
            - ./config.json:/app/config.json:ro
```

Restart the container after changing the config. For different settings by hostname, also mount
`/app/config.<hostname>.json`. See [configure.md](configure.md) for the options Haven adds.

`HAVEN_WEB_PORT` sets the port nginx listens on inside the container (80 by default). Some systems,
such as rootless Podman, may not allow port 80; use one above 1024 there:

```
docker run -e HAVEN_WEB_PORT=8080 -p 8080:8080 ghcr.io/haven-organization/haven-web
```

## Moving from Element Web's image

Haven's image works the same way, so in most setups only the image name needs to change: the config
paths are the same, `ELEMENT_WEB_PORT` still works, and modules in `/modules` are loaded.

## Games

webxdc and Flash games work with no setup. For the few that need a sandbox on a site of its own,
point another hostname at the same container and set `haven.webxdc_sandbox_url`. See
[Game sandbox](configure.md#game-sandbox).

## Building the image

From the root of the repository, with [BuildKit](https://docs.docker.com/build/buildkit/) (the default
in current versions of Docker):

```
docker build -t haven-web .
./docker/test-image.sh haven-web
```

This needs a full git clone, as the version comes from its history. The build has the same options as
the official web version. To change them, pass `--build-arg HAVEN_RUFFLE=` to leave out Flash support,
or `--build-arg HAVEN_BRIDGE_WIDGETS=off` to leave out the Fediverse, Bluesky and Nostr apps.

To package a web build you already have, unpack it to a folder and pass that instead:

```
docker buildx build --build-context webapp=./webapp -t haven-web .
```

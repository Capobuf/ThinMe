#!/bin/sh
# Builds dist/thinme-agent.deb and dist/install.sh, which carries the package's SHA-256; the manager serves both.
# The version comes only from agent/VERSION: package, binary (hello, enrollment) and console show the same one.
set -eu
cd "$(dirname "$0")"
version=$(cat VERSION)
root=$(mktemp -d)
chmod 0755 "$root" # becomes the target system's /
trap 'rm -rf "$root"' EXIT
mkdir -p "$root/DEBIAN" "$root/usr/bin" "$root/usr/lib/systemd/system" dist
CGO_ENABLED=0 GOOS=linux GOARCH=amd64 go build -trimpath -ldflags "-X main.version=$version" \
	-o "$root/usr/bin/thinme-agent" ./cmd/thinme-agent
cp packaging/thinme-agent.service "$root/usr/lib/systemd/system/"
sed "s/@VERSION@/$version/" packaging/control >"$root/DEBIAN/control"
dpkg-deb --build --root-owner-group "$root" dist/thinme-agent.deb >/dev/null
sha=$(sha256sum dist/thinme-agent.deb | cut -d' ' -f1)
sed "s/@SHA256@/$sha/" packaging/install.sh >dist/install.sh
echo "dist/thinme-agent.deb $version $sha"

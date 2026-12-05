#!/bin/sh
# ThinMe agent installer, run by the console's command: sudo sh thinme-install.sh <manager URL>, token on stdin.
# Safe to run again: the same installation keeps its identity and is never enrolled twice.
set -eu

fail() {
	echo "ThinMe: $*" >&2
	exit 1
}

manager=${1:-}
case $manager in
http://* | https://*) ;;
*) fail "indirizzo del server mancante o non valido." ;;
esac
[ "$(id -u)" -eq 0 ] || fail "eseguire con sudo."
. /etc/os-release
[ "${ID:-}" = ubuntu ] && [ "${VERSION_ID:-}" = 26.04 ] ||
	fail "serve Ubuntu Desktop 26.04 LTS, trovato ${PRETTY_NAME:-un sistema sconosciuto}."
[ "$(dpkg --print-architecture)" = amd64 ] || fail "serve un sistema amd64."
[ -d /run/systemd/system ] || fail "systemd non è attivo."
command -v gnome-shell >/dev/null || fail "GNOME non è installato."
IFS= read -r token || fail "token di registrazione mancante."

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
wget -qO "$tmp/thinme-agent.deb" "$manager/api/agent/thinme-agent.deb" ||
	fail "download del pacchetto non riuscito da $manager."
# Filled in by agent/package.sh; the console's command has already checked this script's own hash.
echo "@SHA256@  $tmp/thinme-agent.deb" | sha256sum -c --quiet ||
	fail "il pacchetto scaricato non corrisponde: installazione annullata."
dpkg -i "$tmp/thinme-agent.deb" >/dev/null

install -d -m 0755 /etc/thinme
printf 'THINME_MANAGER=%s\n' "$manager" >/etc/thinme/agent.env
printf '%s\n' "$token" | thinme-agent -manager "$manager" -enroll /var/lib/thinme/credentials.json
systemctl daemon-reload
systemctl enable --quiet thinme-agent
systemctl restart thinme-agent
case $manager in
http://*) echo "ThinMe: attenzione, con http:// il traffico verso il server non è cifrato." ;;
esac
echo "ThinMe: agent installato. Approva la richiesta nella console, in Dispositivi › Richieste."

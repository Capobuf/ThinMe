#!/bin/sh
# ThinMe agent installer, run by the console's command: sudo sh thinme-install.sh <manager URL>, token on stdin.
# Safe to run again: the same installation keeps its identity and is never enrolled twice. With --nuova-registrazione
# a PC the admin removed, revoked or rejected asks for a new identity; the server refuses while it is still managed.
set -eu

fail() {
	echo "ThinMe: $*" >&2
	exit 1
}

manager=${1:-}
again=
case ${2:-} in
'') ;;
--nuova-registrazione) again=-new-identity ;;
*) fail "opzione sconosciuta: $2 (ammessa solo --nuova-registrazione)." ;;
esac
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
# Credentials belong to the manager that issued them: pointing them at another one would leave the agent unable to connect.
if grep -qs '"password":"[^"]' /var/lib/thinme/credentials.json && ! grep -qsxF "THINME_MANAGER=$manager" /etc/thinme/agent.env; then
	fail "dispositivo già registrato con un altro server ($(sed -n 's/^THINME_MANAGER=//p' /etc/thinme/agent.env 2>/dev/null)): installazione annullata, nulla è stato modificato."
fi

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
chmod 0755 "$tmp" # APT reads the local package as its unprivileged _apt user
wget -qO "$tmp/thinme-agent.deb" "$manager/api/agent/thinme-agent.deb" ||
	fail "download del pacchetto non riuscito da $manager."
# Filled in by agent/package.sh; the console's command has already checked this script's own hash.
echo "@SHA256@  $tmp/thinme-agent.deb" | sha256sum -c --quiet ||
	fail "il pacchetto scaricato non corrisponde: installazione annullata."
# APT installs the dependencies (Remmina and its RDP plugin) from the Ubuntu repositories. --reinstall makes a rebuild
# of the same version replace the installed one; an older version is refused (-y without --allow-downgrades).
export DEBIAN_FRONTEND=noninteractive
echo "ThinMe: installazione dell'agent e delle dipendenze dai repository Ubuntu..."
apt-get -qq -o DPkg::Lock::Timeout=300 update ||
	fail "aggiornamento dell'elenco dei pacchetti non riuscito: verificare la connessione ai repository Ubuntu."
apt-get -qq -y -o DPkg::Lock::Timeout=300 install --reinstall "$tmp/thinme-agent.deb" >/dev/null ||
	fail "installazione del pacchetto o delle sue dipendenze non riuscita: registrazione non eseguita."

enrolled=
grep -qs '"password":"[^"]' /var/lib/thinme/credentials.json && [ -z "$again" ] && enrolled=1
install -d -m 0755 /etc/thinme
printf 'THINME_MANAGER=%s\n' "$manager" >/etc/thinme/agent.env
# $again is empty or a single flag: left unquoted so that an empty one adds no argument.
printf '%s\n' "$token" | thinme-agent -manager "$manager" -enroll /var/lib/thinme/credentials.json $again ||
	fail "registrazione non eseguita: le credenziali attuali restano invariate."
systemctl daemon-reload
systemctl enable --quiet thinme-agent
systemctl restart thinme-agent
case $manager in
http://*) echo "ThinMe: attenzione, con http:// il traffico verso il server non è cifrato." ;;
esac
if [ -n "$enrolled" ]; then
	echo "ThinMe: agent aggiornato, il dispositivo conserva la sua identità. Se era stato rimosso dalla console, per registrarlo di nuovo esegui il comando aggiungendo --nuova-registrazione."
else
	echo "ThinMe: agent installato. Adotta la richiesta nella console, in Dispositivi."
fi

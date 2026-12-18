#!/bin/bash
set -eu
private=$(mktemp -d)
trap 'rm -rf -- "$private"' EXIT
export HOME="$private" XDG_DATA_HOME="$private/data" XDG_RUNTIME_DIR="$private/runtime" XDG_CONFIG_HOME="$private/config" XDG_CACHE_HOME="$private/cache"
export XDG_CURRENT_DESKTOP=GNOME INSIGHT_EPHEMERAL_KEYRING=1
unset GNOME_KEYRING_CONTROL GNOME_KEYRING_PID SSH_AUTH_SOCK
mkdir -p -m700 "$XDG_RUNTIME_DIR" "$XDG_CONFIG_HOME" "$XDG_DATA_HOME" "$XDG_CACHE_HOME"
dbus-run-session -- bash -ec '
  head -c 24 /dev/urandom | base64 | gnome-keyring-daemon --unlock --components=secrets >/dev/null
  gnome-keyring-daemon --start --components=secrets >/dev/null
  xvfb-run -a -s "-screen 0 1700x1100x24" node tests/keyring.cjs
'

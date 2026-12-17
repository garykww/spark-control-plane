#!/bin/sh
# Root only long enough to repair a config volume left by an older root
# container. The server always runs as the unprivileged node user.
# chown uses ownership metadata. It does not read file contents, and it
# never touches the SSH mount.
set -eu

config=/app/config

if [ -L "$config" ] || { [ -e "$config" ] && [ ! -d "$config" ]; }; then
  echo "spark-control-plane: /app/config must be a real directory" >&2
  exit 1
fi

# chown(2) follows symlinks. Stay on real directories and files so a link
# inside the volume cannot retarget the SSH mount.
chown_config() {
  find "$config" \( -type d -o -type f \) -exec chown node:node {} +
}

# A root-owned 0600 file is not usable by node even when the directory
# itself is writable. The probe is stat data only.
not_owned_by_node() {
  find "$config" \( -type d -o -type f \) ! -user node | head -n 1 | grep -q .
}

if [ ! -d "$config" ]; then
  mkdir -p "$config"
  chown node:node "$config"
elif ! su-exec node /bin/test -w "$config" || not_owned_by_node; then
  chown_config
fi

exec su-exec node "$@"

#!/usr/bin/env bash
# Runs a command up to 3 times, for install steps that fail when the network does.
#   usage: bash scripts/retry.sh <command> [args...]
attempts=3
wait=${RETRY_WAIT_SECONDS:-15}

for ((attempt = 1; attempt <= attempts; attempt++)); do
  "$@" && exit 0
  status=$?
  if ((attempt < attempts)); then
    echo "::warning::attempt ${attempt} of ${attempts} failed (exit ${status}): $*" >&2
    sleep $((attempt * wait))
  fi
done

echo "::error::failed ${attempts} times: $*" >&2
exit "${status}"

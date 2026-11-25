#!/bin/sh
set -eu
bundle=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
AGENT007_POLICY_KEY=$(cat "$bundle/policy-public-key.txt")
export AGENT007_POLICY_KEY
exec "$bundle/Agent007" "$@"

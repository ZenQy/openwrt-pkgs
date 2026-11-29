#!/bin/sh
#
# Run the full luci-app-sing-box test suite.
#
# Requirements:
#   - ucode interpreter (set UCODE_BIN or have `ucode` on PATH)
#   - node.js
#
set -eu

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

# --- locate a ucode interpreter -----------------------------------
if [ -n "${UCODE_BIN:-}" ]; then
	UCODE="$UCODE_BIN"
elif command -v ucode >/dev/null 2>&1; then
	UCODE="$(command -v ucode)"
elif [ -x /home/nixos/Documents/nixos-kernel/ponwrt/staging_dir/hostpkg/bin/ucode ]; then
	UCODE=/home/nixos/Documents/nixos-kernel/ponwrt/staging_dir/hostpkg/bin/ucode
else
	echo "ERROR: ucode interpreter not found (set UCODE_BIN)" >&2
	exit 2
fi

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' 0

echo "==> ucode syntax check"
"$UCODE" -c -L "$ROOT/root/usr/share/ucode" -o "$TMP/plugin.uc" "$ROOT/root/usr/share/rpcd/ucode/luci.sing-box"

echo "==> backend unit tests"
"$UCODE" -L "$ROOT/root/usr/share/ucode" "$ROOT/tests/backend/test_core.uc"

echo "==> javascript syntax check"
find "$ROOT/htdocs" -name '*.js' -print | while read -r f; do
	node --check "$f"
	echo "    ok: ${f#"$ROOT"/}"
done

echo "==> frontend helper tests"
node "$ROOT/tests/frontend/test_helpers.mjs"

echo "==> module contract tests"
node "$ROOT/tests/frontend/test_modules.mjs"

echo "==> structure tests"
node "$ROOT/tests/structure.mjs"

echo
echo "All tests passed."

#!/bin/sh
# Test the "apply theme" command in a temporary HOME, with zsh, bash and sh.
# It never touches your real Ghostty config.
# Usage: sh test/command-test.sh ['theme value' ...]
set -u
cd "$(dirname "$0")/.."
[ $# -gt 0 ] || set -- "light:Monokai Pro Light Sun,dark:Monokai Pro" "Puppet's Master" "Black Metal (Mayhem)"
pass=0 fail=0
check() { if [ "$1" = ok ]; then pass=$((pass+1)); else fail=$((fail+1)); echo "  FAIL: $2"; fi; }

for value in "$@"; do
  cmd=$(node -e 'process.stdout.write(require("./src/command.js").applyCommand(process.argv[1]))' "$value")
  for shell in zsh bash sh; do
    for setup in none existing-config xdg-config-ghostty appsupport rerun; do
      H=$(mktemp -d)
      C="$H/.config/ghostty/config"
      case $setup in
        existing-config) mkdir -p "$H/.config/ghostty"; printf 'font-size = 14\ntheme = Nord\n# see auto/theme.ghostty\n' > "$C" ;;
        xdg-config-ghostty) mkdir -p "$H/.config/ghostty"; printf 'font-size = 13\n' > "$H/.config/ghostty/config.ghostty"; C="$H/.config/ghostty/config.ghostty" ;;
        appsupport) A="$H/Library/Application Support/com.mitchellh.ghostty"; mkdir -p "$A"; printf 'font-size = 12\n' > "$A/config"; C="$A/config" ;;
        rerun|none) C="$H/.config/ghostty/config.ghostty" ;;
      esac
      before=$( [ -f "$C" ] && grep -v '^$' "$C" | grep -v config-file || true )
      out=$(HOME="$H" XDG_CONFIG_HOME= $shell -c "$cmd" 2>&1); rc=$?
      [ $setup = rerun ] && { out=$(HOME="$H" XDG_CONFIG_HOME= $shell -c "$cmd" 2>&1); rc=$?; }
      T="$(dirname "$C")/auto/theme.ghostty"
      tag="[$value | $shell | $setup]"
      [ $rc -eq 0 ] && check ok || check no "$tag exit $rc: $out"
      [ "$(cat "$T" 2>/dev/null)" = "theme = $value" ] && check ok || check no "$tag theme file: $(cat "$T" 2>&1)"
      n=$(grep -c '^config-file = ?auto/theme.ghostty$' "$C" 2>/dev/null)
      [ "$n" = 1 ] && check ok || check no "$tag include line count: $n"
      after=$(grep -v '^$' "$C" | grep -v config-file || true)
      [ "$before" = "$after" ] && check ok || check no "$tag other config lines changed"
      # Ghostty must load the new theme, also over an old "theme =" line.
      # (Ghostty does not report missing themes, so the command checks that.)
      # Ghostty finds Application Support with a macOS API, not $HOME, so it
      # cannot see the temporary folder. The file checks above cover that case.
      if [ $setup != appsupport ]; then
        got=$(HOME="$H" XDG_CONFIG_HOME= ghostty +show-config 2>/dev/null | grep '^theme = ' || true)
        [ "$got" = "theme = $value" ] && check ok || check no "$tag ghostty loads: $got"
      fi
      rm -rf "$H"
    done
  done
done

# A theme that does not exist must change nothing.
H=$(mktemp -d)
cmd=$(node -e 'process.stdout.write(require("./src/command.js").applyCommand("No Such Theme"))')
out=$(HOME="$H" XDG_CONFIG_HOME= zsh -c "$cmd" 2>&1); rc=$?
[ $rc -ne 0 ] && [ ! -e "$H/.config" ] && check ok || check no "missing theme: rc=$rc out=$out"
echo "  missing-theme output: $out"
rm -rf "$H"

echo "$pass passed, $fail failed"
[ $fail -eq 0 ]

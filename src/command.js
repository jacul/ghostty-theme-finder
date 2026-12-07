// Make a shell command that applies a Ghostty theme.
//
// Safety rules:
// - Run everything in a ( subshell ), so "exit" cannot close the
//   user's terminal and no variables leak into their shell.
// - Put each theme name in single quotes and escape "'" as '\''.
//   Names such as "Puppet's Master" must not break the quoting.
// - Do not edit the main config, except to add one include line, and
//   only when that line is missing. The theme goes into its own file,
//   auto/theme.ghostty, which the command overwrites.
// - Check that each theme exists before changing anything.
// - Do not use "#" comments: interactive zsh does not accept them.
//
// value: the value for "theme =", for example "Nord" or
//        "light:Nord Light,dark:Nord".
"use strict";

function shq(s) {
  return "'" + String(s).replace(/'/g, "'\\''") + "'";
}

function themeNames(value) {
  return value.split(",").map((part) => part.trim().replace(/^(light|dark):/, "").trim()).filter(Boolean);
}

function applyCommand(value) {
  if (/[\n\r]/.test(value)) throw new Error("theme value must be one line");
  const names = themeNames(value).map(shq).join(" ");
  return [
    "(",
    "g=$(command -v ghostty || echo /Applications/Ghostty.app/Contents/MacOS/ghostty)",
    'if [ -x "$g" ]; then',
    `  for n in ${names}; do`,
    `    "$g" +list-themes --plain | sed 's/ ([a-z]*)$//' | grep -qxF "$n" || { echo "Ghostty has no theme named: $n"; exit 1; }`,
    "  done",
    "fi",
    'x="${XDG_CONFIG_HOME:-$HOME/.config}/ghostty"',
    'm="$HOME/Library/Application Support/com.mitchellh.ghostty"',
    'c="$x/config.ghostty"',
    'for f in "$x/config.ghostty" "$x/config" "$m/config.ghostty" "$m/config"; do',
    '  if [ -s "$f" ]; then c="$f"; break; fi',
    "done",
    'd=$(dirname "$c")',
    `mkdir -p "$d/auto" && printf 'theme = %s\\n' ${shq(value)} > "$d/auto/theme.ghostty" || { echo "Could not write $d/auto/theme.ghostty"; exit 1; }`,
    `grep -qE '^[[:space:]]*config-file[[:space:]]*=.*auto/theme[.]ghostty' "$c" 2>/dev/null || printf '\\nconfig-file = ?auto/theme.ghostty\\n' >> "$c" || exit 1`,
    'echo "Theme saved in $d/auto/theme.ghostty"',
    'echo "Reload Ghostty to see it: Cmd+Shift+, (comma)"',
    ")",
  ].join("\n");
}

if (typeof module !== "undefined") module.exports = { applyCommand, shq, themeNames };

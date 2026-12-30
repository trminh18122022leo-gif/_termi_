# Termi session-only ZDOTDIR shim — never modifies user files.
if [[ -r "${TERMI_ORIG_ZDOTDIR:-$HOME}/.zshenv" ]]; then
  source "${TERMI_ORIG_ZDOTDIR:-$HOME}/.zshenv"
fi

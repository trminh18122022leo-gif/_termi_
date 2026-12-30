# Termi session-only ZDOTDIR shim — never modifies user files.
if [[ -n "${TERMI_ORIG_ZDOTDIR:-}" ]]; then
  export ZDOTDIR="${TERMI_ORIG_ZDOTDIR}"
else
  unset ZDOTDIR
fi

if [[ -r "${ZDOTDIR:-$HOME}/.zshrc" ]]; then
  source "${ZDOTDIR:-$HOME}/.zshrc"
fi

if [[ -n "${TERMI_ZSH_INTEGRATION_SCRIPT:-}" && -r "${TERMI_ZSH_INTEGRATION_SCRIPT}" ]]; then
  source "${TERMI_ZSH_INTEGRATION_SCRIPT}"
fi

# Termi — Session-Only Zsh Integration (Phase 2 IntelliSense)
# Loaded strictly per-session without altering ~/.zshrc.

if [[ -z "${__TERMI_ZSH_INTEGRATION_LOADED:-}" ]]; then
  __TERMI_ZSH_INTEGRATION_LOADED=1

  __termi_zsh_preexec() {
    local cmd="$1"
    printf '\033]633;E;%s\007\033]133;C\007' "${cmd//;/\\x3b}"
  }

  __termi_zsh_precmd() {
    local ec=$?
    printf '\033]133;D;%s\007\033]633;P;Cwd=%s\007\033]133;A\007' "$ec" "$PWD"
  }

  autoload -Uz add-zsh-hook
  add-zsh-hook preexec __termi_zsh_preexec
  add-zsh-hook precmd __termi_zsh_precmd
  PROMPT="${PROMPT}%{"$'\e]133;B\a'"%}"
fi

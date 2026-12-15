# Termi — Session-Only Bash Integration (Phase 2 IntelliSense)
# Never modifies persistent ~/.bashrc or ~/.bash_profile.

if [[ -z "${__TERMI_BASH_INTEGRATION_LOADED:-}" ]]; then
  __TERMI_BASH_INTEGRATION_LOADED=1
  __termi_in_command=0

  __termi_preexec() {
    if [[ "$__termi_in_command" == "0" ]]; then
      __termi_in_command=1
      printf '\033]133;C\007'
    fi
  }

  __termi_precmd() {
    local ec=$?
    __termi_in_command=0
    local cwd
    cwd="$(pwd -W 2>/dev/null || pwd)"
    printf '\033]133;D;%s\007\033]633;P;Cwd=%s\007\033]133;A\007' "$ec" "$cwd"
  }

  trap '__termi_preexec' DEBUG
  if [[ -n "${PROMPT_COMMAND:-}" ]]; then
    PROMPT_COMMAND="__termi_precmd; ${PROMPT_COMMAND}"
  else
    PROMPT_COMMAND="__termi_precmd"
  fi
  PS1="${PS1}\[\033]133;B\007\]"
fi

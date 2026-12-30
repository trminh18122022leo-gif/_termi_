# Termi — Session-Only Bash Integration (Phase 2 IntelliSense)
# Never modifies persistent ~/.bashrc or ~/.bash_profile.

# Load standard system & user bash configs (read-only) when invoked via --rcfile
if [[ -r /etc/bash.bashrc ]]; then
  source /etc/bash.bashrc
fi
if [[ -r "${HOME}/.bashrc" ]]; then
  source "${HOME}/.bashrc"
fi

if [[ -z "${__TERMI_BASH_INTEGRATION_LOADED:-}" ]]; then
  __TERMI_BASH_INTEGRATION_LOADED=1
  __termi_in_command=0
  __termi_in_prompt_cmd=0
  __termi_orig_prompt_command="${PROMPT_COMMAND:-}"

  __termi_preexec() {
    if [[ "${__termi_in_prompt_cmd}" == "1" ]]; then
      return
    fi
    if [[ "${BASH_COMMAND:-}" == "__termi_precmd"* ]]; then
      return
    fi
    if [[ "${__termi_in_command}" == "0" ]]; then
      __termi_in_command=1
      printf '\033]133;C\007'
    fi
  }

  __termi_precmd() {
    local ec=$?
    __termi_in_prompt_cmd=1
    __termi_in_command=0
    if [[ -n "${__termi_orig_prompt_command}" ]]; then
      eval "${__termi_orig_prompt_command}"
    fi
    local cwd
    cwd="$(pwd -W 2>/dev/null || pwd)"
    printf '\033]133;D;%s\007\033]633;P;Cwd=%s\007\033]133;A\007' "$ec" "$cwd"
    __termi_in_prompt_cmd=0
  }

  PROMPT_COMMAND="__termi_precmd"
  if [[ "${PS1:-}" != *'133;B'* ]]; then
    PS1="${PS1}\[\033]133;B\007\]"
  fi
  trap '__termi_preexec' DEBUG
fi

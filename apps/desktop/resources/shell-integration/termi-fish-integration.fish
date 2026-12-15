# Termi — Session-Only Fish Integration (Phase 2 IntelliSense)
# Loaded per-session via --init-command without altering ~/.config/fish/config.fish.

if not set -q __TERMI_FISH_INTEGRATION_LOADED
    set -g __TERMI_FISH_INTEGRATION_LOADED 1

    function __termi_fish_preexec --on-event fish_preexec
        printf '\033]633;E;%s\007\033]133;C\007' (string replace -a ';' '\x3b' -- $argv[1])
    end

    function __termi_fish_prompt --on-event fish_prompt
        set -l ec $status
        printf '\033]133;D;%s\007\033]633;P;Cwd=%s\007\033]133;A\007' $ec $PWD
    end
end

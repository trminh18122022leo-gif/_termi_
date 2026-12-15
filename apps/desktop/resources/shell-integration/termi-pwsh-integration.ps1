# Termi — Session-Only PowerShell Integration (Phase 2 IntelliSense Engine)
# Loaded strictly per-session via -NoExit -Command. Never modifies user $PROFILE or system settings.

try {
    $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
    [Console]::InputEncoding = $utf8NoBom
    [Console]::OutputEncoding = $utf8NoBom
    $OutputEncoding = $utf8NoBom
} catch {}

if (-not $global:__TermiIntegrationLoaded) {
    $global:__TermiIntegrationLoaded = $true
    $global:__TermiOriginalPrompt = $function:prompt

    function script:__TermiEscapeOsc633([string]$value) {
        if ([string]::IsNullOrEmpty($value)) { return '' }
        return $value.Replace('\', '\x5c').Replace(';', '\x3b').Replace("`n", '\x0a').Replace("`r", '')
    }

    # Wrap PSConsoleHostReadLine to emit OSC 633;E (command) and OSC 133;C (execution started)
    # without altering any PSReadLine key handlers or breaking native TabExpansion2 / history.
    if ($null -ne (Get-Command PSConsoleHostReadLine -ErrorAction SilentlyContinue)) {
        $global:__TermiOriginalReadLine = $function:PSConsoleHostReadLine
        function global:PSConsoleHostReadLine {
            $line = & $global:__TermiOriginalReadLine
            $esc = [char]27
            $bel = [char]7
            if (-not [string]::IsNullOrWhiteSpace($line)) {
                $encoded = __TermiEscapeOsc633 $line
                [Console]::Write("${esc}]633;E;${encoded}${bel}")
            }
            # Signal command execution started so IntelliSense immediately yields input ownership
            [Console]::Write("${esc}]133;C${bel}")
            return $line
        }
    }

    function global:prompt {
        $lastSuccess = $?
        $lastNativeExit = $global:LASTEXITCODE
        $exitCode = 0
        if (-not $lastSuccess) {
            if ($null -ne $lastNativeExit -and $lastNativeExit -ne 0) {
                $exitCode = [int]$lastNativeExit
            } else {
                $exitCode = 1
            }
        }

        $esc = [char]27
        $bel = [char]7
        $cwd = ''
        try {
            $cwd = (Get-Location).ProviderPath
        } catch {
            $cwd = (Get-Location).Path
        }
        $encodedCwd = __TermiEscapeOsc633 $cwd

        # Emit OSC 133;D;<exitCode>, OSC 633;P;Cwd=<cwd>, OSC 133;A (prompt start)
        $prefix = "${esc}]133;D;${exitCode}${bel}${esc}]633;P;Cwd=${encodedCwd}${bel}${esc}]133;A${bel}"

        $innerPrompt = ''
        if ($null -ne $global:__TermiOriginalPrompt) {
            try {
                $innerPrompt = & $global:__TermiOriginalPrompt
            } catch {
                $innerPrompt = "PS $($executionContext.SessionState.Path.CurrentLocation)$('>' * ($nestedPromptLevel + 1)) "
            }
        } else {
            $innerPrompt = "PS $($executionContext.SessionState.Path.CurrentLocation)$('>' * ($nestedPromptLevel + 1)) "
        }

        # Emit OSC 133;B (prompt end / interactive command input active)
        return "${prefix}${innerPrompt}${esc}]133;B${bel}"
    }
}

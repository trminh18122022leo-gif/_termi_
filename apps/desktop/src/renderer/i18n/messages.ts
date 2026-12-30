import type { AppLocale } from '@termi/shared';
import { useTermiStore } from '../store/useTermiStore.js';

export interface UiMessages {
  nav: {
    workspace: string;
    terminal: string;
    commands: string;
    workflows: string;
    devtools: string;
    aiHub: string;
    connections: string;
    sessions: string;
    shellProfiles: string;
    oscReady: string;
    nativePty: string;
  };
  badges: {
    admin: string;
    readOnly: string;
    broadcast: string;
    markMode: string;
    quake: string;
    zoomed: string;
  };
  titlebar: {
    toggleSidebar: string;
    newTab: string;
    newWindow: string;
    quakeMode: string;
    openAsAdmin: string;
    selectShellProfile: string;
    installedShells: string;
    defaultBadge: string;
    splitVertical: string;
    splitHorizontal: string;
    commandsBtn: string;
    focusMode: string;
    settings: string;
    closeTab: string;
    exited: string;
    renameTab: string;
    tabColor: string;
    clearTabColor: string;
    duplicateTab: string;
    moveTabNewWindow: string;
    moveTabToWindow: string;
    closeOtherTabs: string;
    closeTabsRight: string;
  };
  contextMenu: {
    copy: string;
    paste: string;
    search: string;
    splitRight: string;
    splitDown: string;
    paneZoom: string;
    duplicatePane: string;
    swapPane: string;
    movePaneNewTab: string;
    readOnly: string;
    broadcastInput: string;
    markMode: string;
    copyLastOutput: string;
    exportBuffer: string;
    clearBuffer: string;
    openInExplorer: string;
  };
  modals: {
    multiLinePasteTitle: string;
    multiLinePasteDesc: string;
    pasteAnyway: string;
    cancel: string;
    osc52ReadTitle: string;
    osc52ReadDesc: string;
    deny: string;
    allowOnce: string;
    tabSwitcherTitle: string;
    tabSwitcherPlaceholder: string;
    settingsJsonTitle: string;
    settingsJsonDesc: string;
    formatJson: string;
    saveJson: string;
    savedJson: string;
    quitPromptTitle: string;
    quitPromptDesc: string;
    quitPromptRemember: string;
    quitCloseAll: string;
    quitKeepBackground: string;
  };
  statusbar: {
    noSession: string;
    idle: string;
    secretSafe: string;
    alternateScreen: string;
    intellisenseOff: string;
    nativePty: string;
    changeTheme: string;
  };
  activity: {
    download: string;
    install: string;
    build: string;
    test: string;
    git: string;
    running: string;
    paused: string;
    completed: string;
    failed: string;
  };
  settings: {
    title: string;
    close: string;
    navAriaLabel: string;
    tabAppearance: string;
    tabTerminal: string;
    tabProfiles: string;
    tabKeybindings: string;
    tabIntellisense: string;
    tabSecurity: string;
    tabDiagnostics: string;
    tabExtensions: string;
    searchTabLabels: {
      appearance: string;
      terminal: string;
      profiles: string;
      keybindings: string;
      intellisense: string;
      security: string;
      extensions: string;
      diagnostics: string;
    };
    searchIndex: {
      theme: string;
      language: string;
      backdrop: string;
      focus: string;
      font: string;
      renderer: string;
      scrollback: string;
      sixel: string;
      kitty: string;
      tray: string;
      paste: string;
      quake: string;
      restore: string;
      profiles: string;
      keybindings: string;
      intellisense: string;
      dynamicSpecs: string;
      osc52: string;
      vtQueries: string;
      explorer: string;
      cliShim: string;
      defaultTerm: string;
      mcpGateway: string;
      osc7501: string;
      extensions: string;
      diagnostics: string;
    };
    languageSection: string;
    languageLabel: string;
    languageDesc: string;
    themesTitle: string;
    followSystem: string;
    followSystemDesc: string;
    filterAll: string;
    filterDark: string;
    filterLight: string;
    comparingPrevTheme: string;
    holdAltCompare: string;
    deleteCustomTheme: string;
    customStudioTitle: string;
    customStudioDesc: string;
    customThemeNameAria: string;
    customThemeAppearanceAria: string;
    appearanceDark: string;
    appearanceLight: string;
    colorBg: string;
    colorFg: string;
    colorAccent: string;
    generateApply: string;
    autoThemeWallpaper: string;
    cvdSimulator: string;
    cvdNone: string;
    cvdProtanopia: string;
    cvdDeuteranopia: string;
    cvdTritanopia: string;
    cvdGrayscale: string;
    adaptiveAmbientTitle: string;
    scheduledSwitch: string;
    scheduledSwitchDesc: string;
    lightStartHourTitle: string;
    darkStartHourTitle: string;
    uiDensity: string;
    densityCompact: string;
    densityComfortable: string;
    densitySpacious: string;
    tabLayout: string;
    tabLayoutDesc: string;
    tabLayoutHorizontal: string;
    tabLayoutVertical: string;
    motionLevel: string;
    motionFull: string;
    motionSubtle: string;
    motionOff: string;
    zenMode: string;
    zenModeDesc: string;
    contextTinting: string;
    contextTintingDesc: string;
    unfocusedDim: string;
    tier3Title: string;
    tier3PausedPrefix: string;
    tier3Ready: string;
    cursorTrail: string;
    cursorTrailDesc: string;
    trailOff: string;
    trailWarp: string;
    trailSweep: string;
    trailTail: string;
    trailRipple: string;
    ambientBackdrop: string;
    ambientBackdropDesc: string;
    chooseMedia: string;
    clear: string;
    contrastScrim: string;
    contrastScrimDesc: string;
    pauseOnBattery: string;
    pauseWhenUnfocused: string;
    modesTitle: string;
    backdropMaterial: string;
    backdropMaterialDesc: string;
    backdropNone: string;
    backdropMica: string;
    backdropAcrylic: string;
    backdropTabbed: string;
    retroEffect: string;
    retroEffectDesc: string;
    cleanMode: string;
    cleanModeDesc: string;
    focusMode: string;
    focusModeDesc: string;
    reducedMotion: string;
    reducedMotionDesc: string;
    performanceMode: string;
    performanceModeDesc: string;
    surfaceOpacity: string;
    surfaceOpacityDesc: string;
    importExportTitle: string;
    importPlaceholder: string;
    validateImport: string;
    exportThemePack: string;
    copiedThemePack: string;
    rollbackPack: string;
    exportTermiJson: string;
    copiedTermiJson: string;
    exportWtJson: string;
    copiedWtJson: string;
    resetPrefs: string;
    importOkWithWarnings: string;
    importOkClean: string;
    importFailed: string;
    packImportedMsg: string;
    generatedThemeOk: string;
    extractedPaletteOk: string;
    failedLoadImage: string;
    typographyTitle: string;
    fontFamily: string;
    fontFamilyDesc: string;
    fontSizeLabel: string;
    fontWeightLigatures: string;
    fontWeightLigaturesDesc: string;
    weightRegular: string;
    weightMedium: string;
    weightSemiBold: string;
    weightBold: string;
    lineHeight: string;
    cursorStyle: string;
    cursorBar: string;
    cursorBlock: string;
    cursorUnderline: string;
    cursorBlink: string;
    cursorBlinkDesc: string;
    renderingEngine: string;
    renderingEngineDesc: string;
    rendererAuto: string;
    rendererWebgl: string;
    rendererWasm: string;
    rendererDom: string;
    scrollbackBuffer: string;
    scrollbackBufferDesc: string;
    linesUnit: string;
    lowMemoryTag: string;
    defaultTag: string;
    copyOnSelect: string;
    copyOnSelectDesc: string;
    preWarmTray: string;
    preWarmTrayDesc: string;
    keepSessionsBg: string;
    keepSessionsBgDesc: string;
    bgIdleTtl: string;
    bgIdleTtlDesc: string;
    minutesUnit: string;
    sixelImages: string;
    sixelImagesDesc: string;
    suspendHiddenTabs: string;
    suspendHiddenTabsDesc: string;
    deepPsReadLine: string;
    deepPsReadLineDesc: string;
    dynamicSpecsTitle: string;
    dynamicSpecsDesc: string;
    indexLocalClis: string;
    indexingLocalTools: string;
    indexedToolsMsg: string;
    communitySpecSyncTitle: string;
    communitySpecSyncDesc: string;
    syncUrlPlaceholder: string;
    syncShaPlaceholder: string;
    syncSpecBundle: string;
    verifyingBundleMsg: string;
    syncedBundleMsg: string;
    syncRejectedMsg: string;
    intellisenseModeTitle: string;
    completionEngineMode: string;
    completionEngineModeDesc: string;
    isModeSmart: string;
    isModeBasic: string;
    isModeOff: string;
    aiEnhancedNoticeLabel: string;
    aiEnhancedNoticeDesc: string;
    uiSuggestionControlsTitle: string;
    completionPopup: string;
    completionPopupDesc: string;
    inlineGhostText: string;
    inlineGhostTextDesc: string;
    parameterDocs: string;
    parameterDocsDesc: string;
    projectGitContext: string;
    projectGitContextDesc: string;
    localCommandHistory: string;
    localCommandHistoryDesc: string;
    localHistoryStorageLabel: string;
    localHistoryStorageUnit: string;
    localHistoryCleared: string;
    localHistoryDesc: string;
    clearHistory: string;
    engineTelemetryTitle: string;
    queriesCached: string;
    p50Latency: string;
    p95Latency: string;
    defaultProfileTitle: string;
    defaultShellProfile: string;
    defaultShellDesc: string;
    systemDefault: string;
    defaultWorkingDir: string;
    defaultWorkingDirDescPrefix: string;
    yourHomeDir: string;
    restoreLayout: string;
    restoreLayoutDesc: string;
    startupBehavior: string;
    startupBehaviorDesc: string;
    startupFresh: string;
    startupRestoreLayout: string;
    startupRestoreLayoutBuffer: string;
    rightClickAction: string;
    rightClickActionDesc: string;
    rightClickContextMenu: string;
    rightClickQuickPaste: string;
    warnMultiLinePaste: string;
    warnMultiLinePasteDesc: string;
    bellStyle: string;
    bellStyleDesc: string;
    bellVisual: string;
    bellAudible: string;
    bellNone: string;
    quakeTitle: string;
    quakeHeightSuffix: string;
    quakeDescPrefix: string;
    perProfileOverridesTitle: string;
    noProfilesDiscovered: string;
    profileDisplayName: string;
    profileExecutablePrefix: string;
    profileCwdOverride: string;
    profileCwdOverrideDesc: string;
    profileCwdPlaceholder: string;
    profileRunAsAdmin: string;
    profileRunAsAdminDesc: string;
    profileColorScheme: string;
    profileFollowGlobalTheme: string;
    profileTabAccentColor: string;
    profileFontSizeOverride: string;
    profileFontSizeOverrideDesc: string;
    profileBgImage: string;
    profileBgImageDefaultDesc: string;
    profileChooseBtn: string;
    profileRemoveBtn: string;
    profileResetBtn: string;
    kbSearchPlaceholder: string;
    kbResetDefaults: string;
    kbConflictDetected: string;
    kbPressShortcut: string;
    kbUnbound: string;
    kbUnbindTitle: string;
    kbCategories: {
      tabs: string;
      panes: string;
      navigation: string;
      view: string;
      edit: string;
      tools: string;
    };
    shellIntegrationTitle: string;
    shellIntegrationLabel: string;
    shellIntegrationDesc: string;
    windowsShellTitle: string;
    explorerContextMenu: string;
    explorerContextMenuDesc: string;
    explorerRegisteredMsg: string;
    explorerRemovedMsg: string;
    explorerFailedMsg: string;
    cliPathShim: string;
    cliPathShimDesc: string;
    cliShimInstalledPrefix: string;
    cliShimRemovedMsg: string;
    cliShimFailedMsg: string;
    openWinDefaultTerminal: string;
    openSettingsJson: string;
    securityPostureTitle: string;
    securityRendererIsolation: string;
    securityIsolationActive: string;
    securityIsolationUnknown: string;
    securityCredentialProtection: string;
    securityChecking: string;
    securityAvailable: string;
    securityDisabled: string;
    linuxKeyringRequiredHint: string;
    securityTelemetryLabel: string;
    securityTelemetryValue: string;
    securityShieldTitle: string;
    osc52ReadPolicy: string;
    osc52ReadPolicyDesc: string;
    osc52ReadDeny: string;
    osc52ReadAsk: string;
    osc52WritePolicy: string;
    osc52WritePolicyDesc: string;
    osc52WriteFocused: string;
    osc52WriteDeny: string;
    blockDangerousQueries: string;
    blockDangerousQueriesDesc: string;
    kittyKeyboard: string;
    kittyKeyboardDesc: string;
    globalSearchPlaceholder: string;
    updateIntegrityTitle: string;
    updateChannelLabel: string;
    updateAutoUpdateLabel: string;
    updateEnabled: string;
    updateDisabled: string;
    updateUnknown: string;
    updateTrustedSource: string;
    updateReasonDisabledVi: string;
    updateStatusLabel: string;
    updateAutoCheckLabel: string;
    updateAutoCheckDesc: string;
    updateCheckBtn: string;
    updateDownloadBtn: string;
    updateInstallBtn: string;
    updateVerifiedSignerLabel: string;
    updatePhases: {
      disabled: string;
      idle: string;
      checking: string;
      'up-to-date': string;
      available: string;
      downloading: string;
      verifying: string;
      ready: string;
      installing: string;
      error: string;
      'rolled-back': string;
    };
    updateErrors: {
      UPDATE_DISABLED_CHANNEL: string;
      NETWORK_ERROR: string;
      MANIFEST_INVALID: string;
      ORIGIN_UNTRUSTED: string;
      DOWNLOAD_INTERRUPTED: string;
      SHA512_MISMATCH: string;
      SIGNATURE_INVALID: string;
      SIGNATURE_VERIFIER_ERROR: string;
      PUBLISHER_MISMATCH: string;
      TOCTOU_VERIFICATION_FAILED: string;
      INSTALL_FAILED_ROLLED_BACK: string;
    };
    updateChannelReasons: {
      development: string;
      'unsigned-rc': string;
      'msix-store': string;
      'package-manager': string;
      'signed-release': string;
    };
    defaultTerminalPolicyTitle: string;
    msixIdentityLabel: string;
    msixPackaged: string;
    msixUnpackaged: string;
    defaultTerminalNoteVi: string;
    shortcutsTitle: string;
    shortcutNewTab: string;
    shortcutClosePane: string;
    shortcutSplitVertical: string;
    shortcutSplitHorizontal: string;
    shortcutCommandPalette: string;
    shortcutFind: string;
    shortcutToggleSidebar: string;
    shortcutToggleFocus: string;
    shortcutToggleClean: string;
    shortcutPreferences: string;
    telemetryTitle: string;
    metricWindowReady: string;
    metricProcessTreeRam: string;
    metricActivePtys: string;
    bytesStreamedLabel: string;
    backpressurePausesLabel: string;
    ownedPidsLabel: string;
    conptyRuntimeLabel: string;
    ptyHostModeLabel: string;
    ptyHostExternal: string;
    ptyHostFallback: string;
    ptyHostPidLabel: string;
    ptyHostBreakawayLabel: string;
    refresh: string;
  };
  extensions: {
    securityTitle: string;
    securityDescPrefix: string;
    securityDescMid: string;
    securityDescSuffix: string;
    tier1Title: string;
    installedSuffix: string;
    validateAndHash: string;
    validationRejected: string;
    installValidatedPack: string;
    installedMsgPrefix: string;
    installFailed: string;
    bytesUnit: string;
    countThemes: string;
    countWorkflows: string;
    countCliSpecs: string;
    countSnippets: string;
    countSkills: string;
    uninstallAriaPrefix: string;
    tier2Title: string;
    statusApproved: string;
    statusApprovalRequired: string;
    capabilitiesLabel: string;
    maxMemLabel: string;
    timeoutLabel: string;
    validWasmLabel: string;
    yes: string;
    no: string;
    approvePermissions: string;
    testInSandbox: string;
    revoke: string;
    blockedPrefix: string;
    builtinPlugins: {
      'termi.wasm.json-log-formatter': { name: string; description: string };
      'termi.wasm.status-telemetry': { name: string; description: string };
    };
    signedSdk: {
      sectionTitle: string;
      sectionDesc: string;
      publishersTitle: string;
      publishersEmpty: string;
      publisherLabelPlaceholder: string;
      publisherPemPlaceholder: string;
      addPublisherBtn: string;
      removePublisherAriaPrefix: string;
      publisherAddedMsg: string;
      publisherAddFailedPrefix: string;
      packInputPlaceholder: string;
      verifySignedPackBtn: string;
      verifyRejectedPrefix: string;
      installedPacksTitle: string;
      installedPacksEmpty: string;
      runWasmBtn: string;
      uninstallSignedAriaPrefix: string;
      installedSuccessPrefix: string;
      installRejectedPrefix: string;
      riskLow: string;
      riskSensitive: string;
      modalTitle: string;
      modalSubtitle: string;
      modalPublisherLabel: string;
      modalFingerprintLabel: string;
      modalPackHashLabel: string;
      modalPermissionsHeading: string;
      modalApproveBtn: string;
      modalCancelBtn: string;
      permissions: {
        'theme.register': { label: string; desc: string };
        'snippet.register': { label: string; desc: string };
        'keymap.register': { label: string; desc: string };
        'wasm.execute': { label: string; desc: string };
        'terminal.read_output': { label: string; desc: string };
        'terminal.transform_line': { label: string; desc: string };
        'workspace.read_metadata': { label: string; desc: string };
      };
      errors: {
        INVALID_JSON: string;
        PAYLOAD_TOO_LARGE: string;
        FORBIDDEN_KEY: string;
        PATH_TRAVERSAL: string;
        INVALID_MANIFEST: string;
        UNSIGNED_PACK: string;
        UNSUPPORTED_SIGNATURE_ALGORITHM: string;
        UNTRUSTED_PUBLISHER: string;
        KEY_ID_MISMATCH: string;
        INVALID_SIGNATURE: string;
        CHECKSUM_MISMATCH: string;
        PERMISSION_MISMATCH: string;
        WASM_VALIDATION_FAILED: string;
        PERMISSION_APPROVAL_REQUIRED: string;
      };
    };
  };
  palette: {
    title: string;
    placeholder: string;
    noMatches: string;
  };
  common: {
    settingsRecoveredInvalidJson: string;
    settingsRecoveredInvalidSchema: string;
    wasmFallbackBanner: string;
    conptyFallbackBanner: string;
    ptyHostReattachedBanner: string;
    ptyHostCrashedBanner: string;
    ptyHostFallbackBanner: string;
    ptyHostRestartDisabledBanner: string;
  };
  mcpGateway: {
    title: string;
    subtitle: string;
    statusRunning: string;
    statusStopped: string;
    enableLabel: string;
    enableDesc: string;
    endpointLabel: string;
    portLabel: string;
    applyPortBtn: string;
    persistTokenLabel: string;
    persistTokenDesc: string;
    safeStorageUnavailableNote: string;
    securityNote: string;
    openInAiHubBtn: string;
    agentsTitle: string;
    addAgentPlaceholder: string;
    addAgentBtn: string;
    roleLabel: string;
    roles: {
      'read-only': string;
      'create-session': string;
      'write-with-approval': string;
      'write-trusted': string;
    };
    copyTokenBtn: string;
    copiedTokenLabel: string;
    rotateTokenBtn: string;
    deleteAgentBtn: string;
    defaultBadge: string;
    pendingTitle: string;
    pendingEmpty: string;
    modalTitle: string;
    modalSubtitle: string;
    modalAgentLabel: string;
    modalSessionLabel: string;
    modalCwdLabel: string;
    modalCommandLabel: string;
    modalRiskLabel: string;
    modalHashLabel: string;
    modalExpiresIn: string;
    riskLevels: {
      safe: string;
      caution: string;
      destructive: string;
    };
    approveBtn: string;
    rejectBtn: string;
    auditTitle: string;
    auditEmpty: string;
    clearAuditBtn: string;
    refreshBtn: string;
    auditColTime: string;
    auditColAgent: string;
    auditColTool: string;
    auditColSession: string;
    auditColCommand: string;
    auditColDecision: string;
    auditColApprovedBy: string;
    auditColHash: string;
    decisions: {
      allowed: string;
      denied: string;
      approved: string;
      rejected: string;
      expired: string;
    };
  };
  cockpit: {
    title: string;
    subtitle: string;
    emptyState: string;
    groupByProject: string;
    projectLabel: string;
    ungroupedLabel: string;
    focusSession: string;
    notifyLabel: string;
    privacyLabel: string;
    privacyDesc: string;
    notifyOnErrorLabel: string;
    trustModeLabel: string;
    trustModeDesc: string;
    trustModes: {
      'local-only': string;
      'allow-remote': string;
      off: string;
    };
    reviewGitDiff: string;
    hideDiffDrawer: string;
    statuses: {
      idle: string;
      running: string;
      waiting_input: string;
      done: string;
      error: string;
    };
    sources: {
      osc7501: string;
      heuristic: string;
    };
    blockKinds: {
      permission: string;
      question: string;
      auth: string;
    };
    settingsSectionTitle: string;
  };
  connections: {
    title: string;
    subtitle: string;
    tabHosts: string;
    tabIdentities: string;
    tabLogs: string;
    groupsHeading: string;
    allHosts: string;
    newGroupBtn: string;
    groupNamePlaceholder: string;
    parentGroupRoot: string;
    defaultTagLabel: string;
    defaultIdentityLabel: string;
    defaultProxyPlaceholder: string;
    defaultSnippetPlaceholder: string;
    saveGroupBtn: string;
    deleteGroupBtn: string;
    searchPlaceholder: string;
    filterAllTags: string;
    filterAllAuth: string;
    bulkToggle: string;
    bulkExit: string;
    bulkSelectedCount: string;
    bulkMoveGroup: string;
    bulkAssignIdentity: string;
    bulkDeleteBtn: string;
    bulkConfirmDelete: string;
    addHostBtn: string;
    importBtn: string;
    hostAliasPlaceholder: string;
    hostNamePlaceholder: string;
    portPlaceholder: string;
    userPlaceholder: string;
    keyPathPlaceholder: string;
    certPathPlaceholder: string;
    proxyJumpPlaceholder: string;
    saveHostBtn: string;
    connectBtn: string;
    editBtn: string;
    deleteBtn: string;
    cancelBtn: string;
    inheritedBadge: string;
    overriddenBadge: string;
    noHostsYet: string;
    importTitle: string;
    importFormatLabel: string;
    importFormats: {
      'ssh-config': string;
      'known-hosts': string;
      'putty-reg': string;
      'putty-registry': string;
      mobaxterm: string;
      csv: string;
    };
    importContentPlaceholder: string;
    importPickFileBtn: string;
    importPreviewBtn: string;
    importApplyBtn: string;
    importOverwriteLabel: string;
    importValidHeading: string;
    importDuplicatesHeading: string;
    importSkippedHeading: string;
    importKnownHostsHeading: string;
    importAppliedNotice: string;
    safeStorageOk: string;
    safeStorageUnavailable: string;
    safeStorageFailClosedHint: string;
    newIdentityBtn: string;
    identityNamePlaceholder: string;
    identityUserPlaceholder: string;
    identityAuthLabel: string;
    authTypes: {
      password: string;
      'private-key': string;
      'fido2-sk': string;
      'ssh-certificate': string;
      agent: string;
    };
    identityPasswordPlaceholder: string;
    identityPassphrasePlaceholder: string;
    identityFido2AlgoLabel: string;
    identityResidentLabel: string;
    identityVerifyLabel: string;
    saveIdentityBtn: string;
    hasSecretBadge: string;
    noIdentitiesYet: string;
    certInspectorTitle: string;
    certPathInputPlaceholder: string;
    inspectCertBtn: string;
    certPrincipalsLabel: string;
    certValidUntilLabel: string;
    certKeyIdLabel: string;
    certStatusLabels: {
      valid: string;
      'expiring-soon': string;
      expired: string;
      forever: string;
      unknown: string;
    };
    fido2CardTitle: string;
    fido2VersionLabel: string;
    fido2SkSupported: string;
    fido2SkUnsupported: string;
    fido2WebAuthnPresent: string;
    fido2HardwareNote: string;
    recordLoggingToggle: string;
  };
  sessionLogs: {
    title: string;
    localOnlyBadge: string;
    recordActiveBtn: string;
    stopActiveBtn: string;
    noActiveSession: string;
    encryptLabel: string;
    encryptFailClosedError: string;
    retentionDaysLabel: string;
    maxSizeMbLabel: string;
    saveConfigBtn: string;
    enforceRetentionBtn: string;
    purgeAllBtn: string;
    confirmPurgeLabel: string;
    searchPlaceholder: string;
    searchBtn: string;
    searchMatchesHeading: string;
    noLogsYet: string;
    redactedBadge: string;
    encryptedBadge: string;
    selectLogPrompt: string;
    bookmarkLineBtn: string;
    bookmarkLabelPlaceholder: string;
    bookmarksHeading: string;
    noBookmarksYet: string;
    linePrefix: string;
  };
  portForwarding: {
    tabTunnels: string;
    title: string;
    subtitle: string;
    newTunnelBtn: string;
    namePlaceholder: string;
    selectHostPlaceholder: string;
    modeLabel: string;
    modes: {
      local: string;
      remote: string;
      dynamic: string;
    };
    bindAddressLabel: string;
    bindWarning: string;
    localPortLabel: string;
    remoteHostLabel: string;
    remotePortLabel: string;
    autoReconnectLabel: string;
    saveTunnelBtn: string;
    startBtn: string;
    stopBtn: string;
    deleteBtn: string;
    noTunnelsYet: string;
    statuses: {
      stopped: string;
      starting: string;
      active: string;
      reconnecting: string;
      error: string;
    };
    errors: {
      'port-in-use': string;
      'auth-failed': string;
      'connection-refused': string;
      'network-dropped': string;
      'host-key-failed': string;
      'config-invalid': string;
      'proxy-failed': string;
      unknown: string;
    };
    jumpWizardLabel: string;
    jumpAddPlaceholder: string;
    jumpAddBtn: string;
    jumpChainPrefix: string;
    forwardAgentLabel: string;
    forwardAgentWarning: string;
    proxyLabel: string;
    proxyTypes: {
      none: string;
      http: string;
      socks5: string;
    };
    proxyHostPlaceholder: string;
    proxyPortPlaceholder: string;
    proxyUserPlaceholder: string;
    proxyPassPlaceholder: string;
    retryCounterLabel: string;
  };
  dualSftp: {
    tabSftp: string;
    title: string;
    subtitle: string;
    modeLocalRemote: string;
    modeRemoteRemote: string;
    editorLabel: string;
    editors: {
      default: string;
      vscode: string;
      notepadpp: string;
    };
    localPaneTitle: string;
    remotePaneTitle: string;
    selectHostPlaceholder: string;
    goUpBtn: string;
    refreshBtn: string;
    newFolderPlaceholder: string;
    newFolderBtn: string;
    renamePlaceholder: string;
    renameBtn: string;
    deleteBtn: string;
    confirmDeleteBtn: string;
    cancelBtn: string;
    transferBtn: string;
    editRemoteBtn: string;
    symlinkBadge: string;
    emptyDirLabel: string;
    dropHint: string;
    queueHeading: string;
    clearFinishedBtn: string;
    noTransfersYet: string;
    pauseBtn: string;
    resumeBtn: string;
    retryBtn: string;
    verifiedBadge: string;
    transferStatuses: {
      queued: string;
      running: string;
      paused: string;
      resuming: string;
      completed: string;
      failed: string;
      cancelled: string;
    };
    editSessionsHeading: string;
    dirtyPromptTitle: string;
    dirtyPromptDesc: string;
    uploadNowBtn: string;
    reloadRemoteBtn: string;
    closeEditBtn: string;
    conflictModalTitle: string;
    conflictModalDesc: string;
    conflictBaselineLabel: string;
    conflictCurrentLabel: string;
    overwriteBtn: string;
    saveAsBtn: string;
    saveAsPlaceholder: string;
    sudoModalTitle: string;
    sudoModalDesc: string;
    sudoPasswordPlaceholder: string;
    sudoSaveBtn: string;
    openDualSftpBtn: string;
  };
  zeroSecret: {
    cardTitle: string;
    globalToggleLabel: string;
    globalActiveBadge: string;
    providersHeading: string;
    refreshProvidersBtn: string;
    providerNames: {
      onepassword: string;
      bitwarden: string;
      keepassxc: string;
      wincred: string;
    };
    vaultStatuses: {
      ready: string;
      locked: string;
      'not-installed': string;
      unknown: string;
      unsupported: string;
    };
    testRefHeading: string;
    testRefPlaceholder: string;
    testRefBtn: string;
    testOkMsg: string;
    storageModeLabel: string;
    storageModes: {
      'safe-storage': string;
      'zero-secret': string;
    };
    providerLabel: string;
    secretRefPlaceholder: string;
    keepassDbPlaceholder: string;
    zeroSecretBadge: string;
  };
  gitSync: {
    tabSync: string;
    title: string;
    subtitle: string;
    cryptoBadge: string;
    gitMissingLabel: string;
    remotePlaceholder: string;
    branchPlaceholder: string;
    saveConfigBtn: string;
    checkRemoteBtn: string;
    syncSettingsLabel: string;
    visibilityLabels: {
      public: string;
      'private-or-auth-required': string;
      unknown: string;
      local: string;
    };
    publicRepoWarning: string;
    confirmFirstPushLabel: string;
    confirmPublicRepoLabel: string;
    firstPushConfirmHint: string;
    passphrasePlaceholder: string;
    passphraseRequiredMsg: string;
    syncNowBtn: string;
    savedMsg: string;
    syncOkMsg: string;
    syncFailedMsg: string;
    conflictDetectedMsg: string;
    conflictResolvedMsg: string;
    lastSyncPrefix: string;
    conflictsHeading: string;
    localVersionLabel: string;
    remoteVersionLabel: string;
    keepLocalBtn: string;
    keepRemoteBtn: string;
    keepBothBtn: string;
    historyHeading: string;
    refreshHistoryBtn: string;
    noHistoryYet: string;
    restoreBtn: string;
    confirmRestoreBtn: string;
    restoreOkMsg: string;
  };
  infraHub: {
    tabInfra: string;
    title: string;
    subtitle: string;
    refreshBtn: string;
    scanningLabel: string;
    searchPlaceholder: string;
    allProvidersOption: string;
    runningOnlyLabel: string;
    bulkToggleBtn: string;
    bulkExitBtn: string;
    bulkOpenShellsBtn: string;
    bulkStartBtn: string;
    bulkStopBtn: string;
    bulkConfirmStopBtn: string;
    unavailableToggleLabel: string;
    noNodesFound: string;
    providerNames: {
      wsl: string;
      docker: string;
      podman: string;
      kubernetes: string;
      tailscale: string;
      hyperv: string;
    };
    providerStates: {
      ready: string;
      'not-installed': string;
      'permission-required': string;
      timeout: string;
      error: string;
    };
    openShellBtn: string;
    openVsCodeBtn: string;
    rawFilesBtn: string;
    vsCodeOpenedMsg: string;
    vsCodeMissingMsg: string;
    rawFilesTitle: string;
    rawFilesCloseBtn: string;
    rawFilesPathPlaceholder: string;
    rawFilesGoBtn: string;
    rawFilesMkdirPlaceholder: string;
    rawFilesMkdirBtn: string;
    rawFilesUploadBtn: string;
    rawFilesDownloadBtn: string;
    rawFilesRenameBtn: string;
    rawFilesDeleteBtn: string;
    rawFilesConfirmDeleteBtn: string;
    rawFilesSudoPromptTitle: string;
    rawFilesSudoPasswordPlaceholder: string;
    rawFilesSudoRetryBtn: string;
    rawFilesEmptyDir: string;
    pathScriptsTitle: string;
    pathScriptsEnableLabel: string;
    pathScriptsPositionPrepend: string;
    pathScriptsPositionAppend: string;
    pathScriptsNamePlaceholder: string;
    pathScriptsContentPlaceholder: string;
    pathScriptsSaveBtn: string;
    pathScriptsDeleteBtn: string;
    pathScriptsEmpty: string;
    pathScriptsHint: string;
  };
}

export const UI_MESSAGES: Record<AppLocale, UiMessages> = {
  en: {
    nav: {
      workspace: 'Workspace',
      terminal: 'Terminal',
      commands: 'Commands',
      workflows: 'Workflows',
      devtools: 'Developer Tools',
      aiHub: 'AI Hub',
      connections: 'Connections',
      sessions: 'Sessions',
      shellProfiles: 'Shell Profiles',
      oscReady: 'OSC ready',
      nativePty: 'Native PTY',
    },
    badges: {
      admin: 'ADMIN',
      readOnly: 'READ-ONLY',
      broadcast: 'BROADCAST',
      markMode: 'MARK MODE',
      quake: 'QUAKE',
      zoomed: 'ZOOMED',
    },
    titlebar: {
      toggleSidebar: 'Toggle Sidebar',
      newTab: 'New Tab',
      newWindow: 'New Window',
      quakeMode: 'Toggle Quake Window',
      openAsAdmin: 'Open as Administrator',
      selectShellProfile: 'Select Shell Profile',
      installedShells: 'Installed Shells',
      defaultBadge: 'default',
      splitVertical: 'Split Right (Vertical)',
      splitHorizontal: 'Split Down (Horizontal)',
      commandsBtn: 'Commands',
      focusMode: 'Focus Mode',
      settings: 'Settings',
      closeTab: 'Close Tab',
      exited: 'exited',
      renameTab: 'Rename Tab',
      tabColor: 'Tab Color',
      clearTabColor: 'Clear Color',
      duplicateTab: 'Duplicate Tab',
      moveTabNewWindow: 'Move Tab to New Window',
      moveTabToWindow: 'Move Tab to',
      closeOtherTabs: 'Close Other Tabs',
      closeTabsRight: 'Close Tabs to the Right',
    },
    contextMenu: {
      copy: 'Copy',
      paste: 'Paste',
      search: 'Find in Terminal',
      splitRight: 'Split Right',
      splitDown: 'Split Down',
      paneZoom: 'Toggle Pane Zoom',
      duplicatePane: 'Duplicate Pane',
      swapPane: 'Swap Pane with Neighbor',
      movePaneNewTab: 'Move Pane to New Tab',
      readOnly: 'Read-Only Mode',
      broadcastInput: 'Broadcast Input to Tab',
      markMode: 'Mark Mode (Keyboard Select)',
      copyLastOutput: 'Copy Last Command Output',
      exportBuffer: 'Export Buffer to File...',
      clearBuffer: 'Clear Buffer',
      openInExplorer: 'Open Current Folder in Explorer',
    },
    modals: {
      multiLinePasteTitle: 'Multi-Line Paste Warning',
      multiLinePasteDesc:
        'Clipboard text contains multiple lines and may immediately execute commands in your shell. Review before pasting:',
      pasteAnyway: 'Paste Anyway',
      cancel: 'Cancel',
      osc52ReadTitle: 'Clipboard Read Request (OSC 52)',
      osc52ReadDesc:
        'A terminal program is asking to read your system clipboard via OSC 52. Deny unless you explicitly trust the active command.',
      deny: 'Deny',
      allowOnce: 'Allow Once',
      tabSwitcherTitle: 'Switch Tab',
      tabSwitcherPlaceholder: 'Filter open tabs by title or directory...',
      settingsJsonTitle: 'Settings JSON Editor',
      settingsJsonDesc:
        'Direct Zod v4-validated editing of Termi settings.json with atomic disk writes.',
      formatJson: 'Format JSON',
      saveJson: 'Validate & Save',
      savedJson: 'Settings saved and synchronized across all windows.',
      quitPromptTitle: 'Active terminal sessions are still running',
      quitPromptDesc:
        '{count} session(s) are currently active. Do you want to close all sessions and exit completely, or keep them running in the background until idle timeout?',
      quitPromptRemember: 'Remember my choice (changeable anytime in Settings)',
      quitCloseAll: 'Quit & close all sessions',
      quitKeepBackground: 'Keep sessions running',
    },
    statusbar: {
      noSession: 'No session',
      idle: 'Idle',
      secretSafe: 'Secret Input Safe',
      alternateScreen: 'Alternate Screen',
      intellisenseOff: 'IntelliSense Off',
      nativePty: 'Native PTY',
      changeTheme: 'Change Theme',
    },
    activity: {
      download: 'Downloading',
      install: 'Installing',
      build: 'Building',
      test: 'Testing',
      git: 'Syncing Git',
      running: 'Running',
      paused: 'Paused',
      completed: 'Done',
      failed: 'Exit',
    },
    settings: {
      title: 'Preferences',
      close: 'Close Settings',
      navAriaLabel: 'Settings sections',
      tabAppearance: 'Appearance & Themes',
      tabTerminal: 'Terminal & Profiles',
      tabProfiles: 'Profile Overrides',
      tabKeybindings: 'Keyboard Shortcuts',
      tabIntellisense: 'IntelliSense',
      tabSecurity: 'Shell & Security',
      tabDiagnostics: 'Diagnostics',
      tabExtensions: 'Packs & WASM',
      searchTabLabels: {
        appearance: 'Appearance',
        terminal: 'Terminal',
        profiles: 'Profiles',
        keybindings: 'Shortcuts',
        intellisense: 'IntelliSense',
        security: 'Security',
        extensions: 'Packs & WASM',
        diagnostics: 'Diagnostics',
      },
      searchIndex: {
        theme: 'Themes & Palette Studio',
        language: 'Language (English / Tiếng Việt)',
        backdrop: 'Window Backdrop Material (Mica/Acrylic)',
        focus: 'Focus Mode / Clean Mode / Reduced Motion',
        font: 'Font Family, Size & Ligatures',
        renderer: 'Terminal Engine (WebGL2 / WASM Ghostty / DOM)',
        scrollback: 'Scrollback Buffer Lines',
        sixel: 'Sixel / iTerm2 Inline Images',
        kitty: 'Kitty Keyboard Protocol (CSI u)',
        tray: 'Keep Pre-Warmed in System Tray',
        paste: 'Multi-Line Paste Guard & Right-Click',
        quake: 'Quake Mode Dropdown Hotkey',
        restore: 'Window Persistence & Startup Behavior',
        profiles: 'Per-Profile Overrides & Elevation',
        keybindings: 'Keyboard Shortcuts & Actions Editor',
        intellisense: 'IntelliSense Mode, Ghost Text & Docs',
        dynamicSpecs: 'Local CLI Indexing & Spec Sync',
        osc52: 'OSC 52 Clipboard Read/Write Policy',
        vtQueries: 'Block Dangerous VT Queries (CSI 21 t / DECRQSS)',
        explorer: 'Windows Explorer Context Menu ("Open in Termi")',
        cliShim: 'CLI Launcher (`termi` in User PATH)',
        defaultTerm: 'Default Terminal Policy (MSIX / ITerminalHandoff)',
        mcpGateway: 'Local MCP Agent Gateway (Loopback RBAC)',
        osc7501: 'OSC 7501 Agent Status & Notification Privacy',
        extensions: 'Packs & WASM Sandbox Plugins',
        diagnostics: 'Process Memory, ConPTY & PID Diagnostics',
      },
      languageSection: 'Language & Localization',
      languageLabel: 'Interface Language',
      languageDesc:
        'Applies to UI chrome only. Raw terminal output, shell commands, package IDs, and fingerprints are never translated.',
      themesTitle: 'Themes (Live Preview · Zero PTY Reset)',
      followSystem: 'Follow System Appearance',
      followSystemDesc:
        'Automatically switch between your chosen dark and light themes with OS settings.',
      filterAll: 'All',
      filterDark: 'Dark',
      filterLight: 'Light',
      comparingPrevTheme: 'Comparing previous theme',
      holdAltCompare: 'Hold Alt to compare',
      deleteCustomTheme: 'Delete Custom Theme',
      customStudioTitle: 'Appearance & OKLCH Palette Studio',
      customStudioDesc:
        'Generate perceptually uniform OKLCH palettes with live WCAG 2.2 AA, APCA Lc, and CVD contrast auditing.',
      customThemeNameAria: 'Custom theme name',
      customThemeAppearanceAria: 'Custom theme appearance',
      appearanceDark: 'Dark',
      appearanceLight: 'Light',
      colorBg: 'BG',
      colorFg: 'FG',
      colorAccent: 'Accent',
      generateApply: 'Generate OKLCH & Apply',
      autoThemeWallpaper: 'From Wallpaper',
      cvdSimulator: 'CVD Simulator Preview',
      cvdNone: 'Normal Vision',
      cvdProtanopia: 'Protanopia (Red-blind)',
      cvdDeuteranopia: 'Deuteranopia (Green-blind)',
      cvdTritanopia: 'Tritanopia (Blue-blind)',
      cvdGrayscale: 'Grayscale',
      adaptiveAmbientTitle: 'Tier 2 — Context-Reactive Ambient & Layout',
      scheduledSwitch: 'Scheduled Dark/Light Auto-Switch',
      scheduledSwitchDesc: 'Switch between preferred Light and Dark themes by local hour (0–23).',
      lightStartHourTitle: 'Light start hour',
      darkStartHourTitle: 'Dark start hour',
      uiDensity: 'UI Density',
      densityCompact: 'Compact',
      densityComfortable: 'Comfortable',
      densitySpacious: 'Spacious',
      tabLayout: 'Tab Layout',
      tabLayoutDesc: 'Switch between classic horizontal tabs and collapsible vertical sidebar tabs.',
      tabLayoutHorizontal: 'Horizontal',
      tabLayoutVertical: 'Vertical Sidebar',
      motionLevel: 'Motion Level',
      motionFull: 'Full',
      motionSubtle: 'Subtle (Default)',
      motionOff: 'Off',
      zenMode: 'Zen / Minimal Mode',
      zenModeDesc: 'Hide chrome bars for distraction-free terminal work.',
      contextTinting: 'Context & Safety Tinting',
      contextTintingDesc: 'Subtle top accent & CVD-safe [PROD]/[ADMIN]/[STAGING]/[WSL] badges.',
      unfocusedDim: 'Unfocused Pane Dimming',
      tier3Title: 'Tier 3 — Opt-In Controlled Motion & Ambient Backdrop',
      tier3PausedPrefix: 'Paused',
      tier3Ready: 'Ready (0% Idle GPU)',
      cursorTrail: 'Smooth Cursor Trail',
      cursorTrailDesc: 'Event-driven overlay that rests at 0% GPU while the cursor is idle.',
      trailOff: 'Off (Default)',
      trailWarp: 'Warp',
      trailSweep: 'Sweep',
      trailTail: 'Tail',
      trailRipple: 'Ripple',
      ambientBackdrop: 'Local Ambient Backdrop (Image / Muted Video)',
      ambientBackdropDesc: 'Local PNG/JPG/WEBP/GIF (<=8 MB) or MP4/WebM (<=12 MB). Zero external URLs.',
      chooseMedia: 'Choose Media',
      clear: 'Clear',
      contrastScrim: 'Mandatory Contrast Scrim',
      contrastScrimDesc: 'Minimum clamped to 55% for readable APCA/WCAG text.',
      pauseOnBattery: 'Pause Tier 3 Effects on Battery',
      pauseWhenUnfocused: 'Pause Tier 3 Effects When Unfocused',
      modesTitle: 'Interface Modes, Materials & Motion',
      backdropMaterial: 'Windows 11 Backdrop Material',
      backdropMaterialDesc:
        'Native DWM Mica, Acrylic, or Tabbed backdrop (automatically disabled in Performance Mode).',
      backdropNone: 'Opaque (Default)',
      backdropMica: 'Windows 11 Mica',
      backdropAcrylic: 'Windows 11 Acrylic',
      backdropTabbed: 'Windows 11 Tabbed',
      retroEffect: 'Retro CRT Scanline Effect',
      retroEffectDesc:
        'Subtle optional CRT scanline & phosphor glow overlay (disabled in Performance / Reduced Motion modes).',
      cleanMode: 'Clean Mode',
      cleanModeDesc: 'Hides secondary toolbar chrome and pane headers for a quieter workspace.',
      focusMode: 'Focus Mode',
      focusModeDesc: 'Devotes the entire window exclusively to the terminal viewport.',
      reducedMotion: 'Reduced Motion',
      reducedMotionDesc: 'Disables UI transitions, smooth scrolling, and cursor blinking.',
      performanceMode: 'Performance Mode',
      performanceModeDesc: 'Uses opaque surfaces with zero blur and minimal transition overhead.',
      surfaceOpacity: 'Surface Opacity',
      surfaceOpacityDesc: 'Adjust overlay surface translucency (72% – 100%).',
      importExportTitle: 'Theme Import / Export (JSON-Only · Read-Only External Export)',
      importPlaceholder: 'Paste a TermiTheme v1 JSON or Themer-style ColorSet JSON (shade0, shade7, accent0..accent7)...',
      validateImport: 'Validate & Import JSON',
      exportThemePack: 'Export .termi-theme.json',
      copiedThemePack: 'Copied .termi-theme.json',
      rollbackPack: 'Rollback Pack',
      exportTermiJson: 'Export Termi Theme JSON',
      copiedTermiJson: 'Copied Termi Theme JSON',
      exportWtJson: 'Copy Windows Terminal Scheme',
      copiedWtJson: 'Copied Windows Terminal Scheme',
      resetPrefs: 'Reset Preferences',
      importOkWithWarnings: 'Theme imported and applied.',
      importOkClean: 'Theme validated, imported, and applied without interrupting active sessions.',
      importFailed: 'Failed to import theme JSON.',
      packImportedMsg: 'Imported .termi-theme.json pack (use Rollback to revert in 1 click).',
      generatedThemeOk: 'Generated OKLCH theme "{name}" (APCA Lc enforced) without interrupting active PTYs.',
      extractedPaletteOk: 'Extracted OKLCH palette "{name}" with APCA |Lc| >= 75 contrast.',
      failedLoadImage: 'Failed to load image',
      typographyTitle: 'Typography, Cursor & Interaction',
      fontFamily: 'Terminal Font Family',
      fontFamilyDesc: 'Uses installed monospace fonts; never bundles proprietary fonts.',
      fontSizeLabel: 'Font Size',
      fontWeightLigatures: 'Font Weight & Ligatures',
      fontWeightLigaturesDesc: 'Adjust monospace weight and toggle programming ligatures live (disabled in Performance Mode).',
      weightRegular: 'Regular',
      weightMedium: 'Medium (500)',
      weightSemiBold: 'SemiBold (600)',
      weightBold: 'Bold',
      lineHeight: 'Line Height',
      cursorStyle: 'Cursor Style',
      cursorBar: 'Bar',
      cursorBlock: 'Block',
      cursorUnderline: 'Underline',
      cursorBlink: 'Cursor Blink',
      cursorBlinkDesc: 'Blinks the terminal caret when focused (automatically disabled in Reduced Motion).',
      renderingEngine: 'Rendering Engine',
      renderingEngineDesc:
        'Standard WebGL2 is the default and currently delivers lower interactive echo latency on Windows; automatic DOM fallback on context loss.',
      rendererAuto: 'Auto (Standard WebGL2 → DOM Fallback)',
      rendererWebgl: 'Standard WebGL2 GPU (Recommended)',
      rendererWasm: 'WASM High-Throughput (Experimental / Beta)',
      rendererDom: 'Low-Memory DOM Fallback',
      scrollbackBuffer: 'Scrollback Buffer',
      scrollbackBufferDesc:
        'Lower values reduce per-session renderer RAM without interrupting running shells.',
      linesUnit: 'lines',
      lowMemoryTag: 'Low Memory',
      defaultTag: 'Default',
      copyOnSelect: 'Copy on Select',
      copyOnSelectDesc: 'Automatically copy highlighted terminal text to the clipboard.',
      preWarmTray: 'Keep Pre-Warmed in System Tray',
      preWarmTrayDesc:
        'Opt-in instant launch: closing the last window hides Termi to the tray instead of exiting (use Tray → Quit to exit completely).',
      keepSessionsBg: 'Keep sessions running in background on close',
      keepSessionsBgDesc:
        'Off by default. When enabled, closing Termi detaches the independent PTY Host so shells and AI agents keep running until idle timeout.',
      bgIdleTtl: 'Background Host idle timeout',
      bgIdleTtlDesc:
        'Automatically terminates the detached PTY Host and all remaining shells after no window is attached for this duration.',
      minutesUnit: 'min',
      sixelImages: 'Sixel & Inline Images (Memory-Bounded)',
      sixelImagesDesc:
        'Enables Sixel / iTerm2 inline graphics live with strict 4 MP / 32 MB anti-DoS caps (disabled in Performance Mode).',
      suspendHiddenTabs: 'Suspend GPU Rendering for Hidden Tabs',
      suspendHiddenTabsDesc:
        'Releases WebGL2 contexts and Kitty image bitmaps while a tab is in the background to save VRAM (scrollback and running shells stay intact).',
      deepPsReadLine: 'Deep PowerShell Buffer Sync (PSReadLine)',
      deepPsReadLineDesc:
        'Session-only opt-in hook syncing PowerShell Up/Down history recall to IntelliSense via OSC 633;P;BufferB64 (never edits $PROFILE).',
      dynamicSpecsTitle: 'Dynamic Local CLI & PowerShell Specs',
      dynamicSpecsDesc:
        'Safely inspects installed allowlisted CLI tools (--help, shell: false) and read-only PowerShell cmdlets with local mtime caching.',
      indexLocalClis: 'Index Local CLIs',
      indexingLocalTools: 'Indexing installed local CLI tools...',
      indexedToolsMsg: 'Indexed {count} local tools ({total} dynamic specs cached).',
      communitySpecSyncTitle: 'Opt-In Community Spec / TLDR Bundle Sync',
      communitySpecSyncDesc:
        'Downloads a user-specified HTTPS JSON spec bundle verified by constant-time SHA-256 (zero network calls at startup).',
      syncUrlPlaceholder: 'https://.../termi-specs-bundle.json',
      syncShaPlaceholder: 'Expected SHA-256 (64 hex)',
      syncSpecBundle: 'Verify & Sync',
      verifyingBundleMsg: 'Verifying HTTPS bundle SHA-256...',
      syncedBundleMsg: 'Synced {name} v{version} ({count} specs, SHA-256 verified).',
      syncRejectedMsg: 'Sync rejected: {error}',
      intellisenseModeTitle: 'IntelliSense Mode',
      completionEngineMode: 'Completion Engine Mode',
      completionEngineModeDesc:
        'OFF uses native shell behavior only; BASIC provides local commands, flags, paths & env names; SMART adds Git refs, project scripts, and sanitized local history.',
      isModeSmart: 'Smart (Recommended)',
      isModeBasic: 'Basic (Local Static & Paths)',
      isModeOff: 'Off (Native Terminal Only)',
      aiEnhancedNoticeLabel: 'AI Enhanced Mode (Opt-In Interface):',
      aiEnhancedNoticeDesc:
        'Disabled by default in this release candidate. Normal local completion never makes network or AI requests.',
      uiSuggestionControlsTitle: 'UI & Suggestion Controls',
      completionPopup: 'Completion Popup',
      completionPopupDesc:
        'Show compact cursor-anchored suggestion list (Tab to insert, Esc to dismiss, Ctrl+Space to invoke).',
      inlineGhostText: 'Inline Ghost Text',
      inlineGhostTextDesc: 'Preview the top suffix inline at the cursor without executing commands.',
      parameterDocs: 'Parameter Documentation',
      parameterDocsDesc: 'Display concise inline usage and flag documentation beside the popup.',
      projectGitContext: 'Project & Git Context',
      projectGitContextDesc:
        'Read-only local inspection of .git refs and package.json / pyproject.toml scripts (zero code execution).',
      localCommandHistory: 'Local Command History',
      localCommandHistoryDesc:
        'Sanitized local-only history (secrets, tokens, passwords, and private key commands are never stored).',
      localHistoryStorageLabel: 'Local History Storage',
      localHistoryStorageUnit: 'sanitized entries',
      localHistoryCleared: 'Local IntelliSense history cleared.',
      localHistoryDesc: 'Stored locally on disk only; never uploaded.',
      clearHistory: 'Clear History',
      engineTelemetryTitle: 'Engine Telemetry (Measured)',
      queriesCached: 'Queries (Cached)',
      p50Latency: 'p50 Latency',
      p95Latency: 'p95 Latency',
      defaultProfileTitle: 'Default Profile, Startup & Quake Mode',
      defaultShellProfile: 'Default Shell Profile',
      defaultShellDesc: 'Discovered automatically from installed shells on this system.',
      systemDefault: 'System Default',
      defaultWorkingDir: 'Default Working Directory',
      defaultWorkingDirDescPrefix: 'Leave blank to start in',
      yourHomeDir: 'your home directory',
      restoreLayout: 'Restore Workspace Layout',
      restoreLayoutDesc:
        'Reopens saved tabs, split panes, profiles, and directories on launch (does not restore terminated processes).',
      startupBehavior: 'Startup Behavior',
      startupBehaviorDesc:
        'Optional buffer restore passes every line through Termi\'s secret redactor before writing to disk.',
      startupFresh: 'Start Fresh',
      startupRestoreLayout: 'Restore Layout, Profiles & CWDs',
      startupRestoreLayoutBuffer: 'Restore Layout + Redacted Scrollback',
      rightClickAction: 'Right-Click Behavior',
      rightClickActionDesc:
        'Show Windows Terminal–style context menu or quick-paste on right-click.',
      rightClickContextMenu: 'Context Menu',
      rightClickQuickPaste: 'Copy / Quick Paste',
      warnMultiLinePaste: 'Warn Before Multi-Line Paste',
      warnMultiLinePasteDesc:
        'Prompt with a preview before pasting multi-line clipboard text into a live shell.',
      bellStyle: 'Terminal Bell Style',
      bellStyleDesc: 'Visual border flash, subtle audible chime, or silent.',
      bellVisual: 'Visual Flash',
      bellAudible: 'Audible Tone',
      bellNone: 'None',
      quakeTitle: 'Quake Mode Dropdown Window',
      quakeHeightSuffix: '% height',
      quakeDescPrefix: 'Dropdown terminal anchored to top of monitor (global hotkey:',
      perProfileOverridesTitle: 'Per-Profile Overrides',
      noProfilesDiscovered: 'No profiles discovered.',
      profileDisplayName: 'Display Name',
      profileExecutablePrefix: 'Executable:',
      profileCwdOverride: 'Starting Directory Override',
      profileCwdOverrideDesc: 'Leave blank to inherit global default CWD.',
      profileCwdPlaceholder: 'e.g. C:\\Projects',
      profileRunAsAdmin: 'Run This Profile as Administrator',
      profileRunAsAdminDesc:
        'Spawns a dedicated UAC-elevated Termi window (never mixes elevated PTYs into standard windows).',
      profileColorScheme: 'Color Scheme Override',
      profileFollowGlobalTheme: 'Follow Global Theme',
      profileTabAccentColor: 'Default Tab Accent Color',
      profileFontSizeOverride: 'Font Size Override',
      profileFontSizeOverrideDesc: 'Cursor style & custom cursor color.',
      profileBgImage: 'Custom Background Image',
      profileBgImageDefaultDesc: 'CSP-safe validated local PNG/JPG/WEBP image (max 8 MB).',
      profileChooseBtn: 'Choose...',
      profileRemoveBtn: 'Remove',
      profileResetBtn: 'Reset Profile Overrides',
      kbSearchPlaceholder: 'Search 34 Termi actions & shortcuts...',
      kbResetDefaults: 'Reset Defaults',
      kbConflictDetected: 'Keybinding Conflict Detected:',
      kbPressShortcut: 'Press shortcut…',
      kbUnbound: 'Unbound',
      kbUnbindTitle: 'Unbind shortcut',
      kbCategories: {
        tabs: 'tabs',
        panes: 'panes',
        navigation: 'navigation',
        view: 'view',
        edit: 'edit',
        tools: 'tools',
      },
      shellIntegrationTitle: 'Shell Integration (IntelliSense Foundation)',
      shellIntegrationLabel: 'Session-Scoped Shell Integration (OSC 133 / 633)',
      shellIntegrationDesc:
        'Enables prompt, CWD, and exit-code tracking strictly for the current session without modifying persistent shell profiles ($PROFILE, .bashrc, .zshrc).',
      windowsShellTitle: 'Windows Shell Integration (Per-User HKCU · Opt-In & Reversible)',
      explorerContextMenu: 'Explorer Context Menu ("Open in Termi")',
      explorerContextMenuDesc:
        'Registers HKCU Directory & Background shell entries only. Cleanly removed on uninstall; never touches HKLM or Windows Terminal.',
      explorerRegisteredMsg: 'Registered per-user HKCU Explorer context menu.',
      explorerRemovedMsg: 'Removed per-user HKCU Explorer context menu cleanly.',
      explorerFailedMsg: 'Failed to update Explorer context menu.',
      cliPathShim: 'Install `termi` CLI Launcher on User PATH',
      cliPathShimDesc:
        'Adds per-user `%LOCALAPPDATA%\\Termi\\bin\\termi.cmd` to HKCU PATH without conflicting with `wt.exe`.',
      cliShimInstalledPrefix: 'Installed termi.cmd shim at',
      cliShimRemovedMsg: 'Removed termi.cmd shim and user PATH entry.',
      cliShimFailedMsg: 'Failed to update CLI shim.',
      openWinDefaultTerminal: 'Open Windows Default Terminal Settings',
      openSettingsJson: 'Open Settings JSON (Ctrl+Shift+,)',
      securityPostureTitle: 'Security & Privacy Posture',
      securityRendererIsolation: 'Renderer Isolation:',
      securityIsolationActive: 'Active (contextIsolation=true, sandbox=true, nodeIntegration=false)',
      securityIsolationUnknown: 'Unknown',
      securityCredentialProtection: 'OS Credential Protection:',
      securityChecking: 'Checking...',
      securityAvailable: 'Available',
      securityDisabled: 'Disabled',
      linuxKeyringRequiredHint:
        'Linux Secret Service (gnome-keyring or KWallet) is unavailable. Termi blocked the insecure Electron basic_text fallback and refuses to store secrets in plaintext. Start gnome-keyring or KWallet to enable credential storage.',
      securityTelemetryLabel: 'Telemetry & History Upload:',
      securityTelemetryValue: 'Disabled (Strictly Local-First)',
      securityShieldTitle: '2026 Terminal Security Shield (CWE-150)',
      osc52ReadPolicy: 'OSC 52 Clipboard Read Policy',
      osc52ReadPolicyDesc:
        'Controls whether terminal apps can read your clipboard via OSC 52 (`?`). Defaults to Deny.',
      osc52ReadDeny: 'Deny (Recommended)',
      osc52ReadAsk: 'Ask Every Time',
      osc52WritePolicy: 'OSC 52 Clipboard Write Policy',
      osc52WritePolicyDesc:
        'Allows apps to copy text via OSC 52 only while this Termi window is actively focused.',
      osc52WriteFocused: 'Focused Window Only',
      osc52WriteDeny: 'Deny',
      blockDangerousQueries: 'Block Dangerous VT Queries (CSI 21 t / DECRQSS)',
      blockDangerousQueriesDesc:
        'Prevents title/state echo loops and zero-click query injection from untrusted output.',
      kittyKeyboard: 'Kitty Keyboard Protocol (CSI u)',
      kittyKeyboardDesc:
        'Progressive enhancement for Shift+Enter, Ctrl+Shift+*, Neovim, and modern AI CLIs.',
      globalSearchPlaceholder: 'Search all settings...',
      updateIntegrityTitle: 'Update Integrity & Distribution Channel',
      updateChannelLabel: 'Channel:',
      updateAutoUpdateLabel: 'Auto-Update:',
      updateEnabled: 'Enabled',
      updateDisabled: 'Disabled',
      updateUnknown: 'unknown',
      updateTrustedSource: 'Trusted release source:',
      updateReasonDisabledVi: '',
      updateStatusLabel: 'Status:',
      updateAutoCheckLabel: 'Check for Updates Automatically (Opt-In)',
      updateAutoCheckDesc:
        'Only available on signed standalone releases. Disabled by default to preserve zero-telemetry local-first operation.',
      updateCheckBtn: 'Check for Updates',
      updateDownloadBtn: 'Download Update',
      updateInstallBtn: 'Install & Restart',
      updateVerifiedSignerLabel: 'Verified signer:',
      updatePhases: {
        disabled: 'Disabled on this channel',
        idle: 'Ready (manual check)',
        checking: 'Checking for updates...',
        'up-to-date': 'Up to date',
        available: 'Update available',
        downloading: 'Downloading update...',
        verifying: 'Verifying SHA-512 & signature...',
        ready: 'Verified & ready to install',
        installing: 'Launching verified installer...',
        error: 'Update rejected',
        'rolled-back': 'Rolled back cleanly (old version kept)',
      },
      updateErrors: {
        UPDATE_DISABLED_CHANNEL: 'In-app updates are strictly disabled on this build channel.',
        NETWORK_ERROR: 'Could not reach the release feed. Your current version is unaffected.',
        MANIFEST_INVALID: 'Update manifest (latest.yml) is invalid or unsafe and was rejected.',
        ORIGIN_UNTRUSTED: 'Update URL is outside the trusted HTTPS release origin allowlist.',
        DOWNLOAD_INTERRUPTED: 'Download was interrupted or incomplete. Temporary files were deleted.',
        SHA512_MISMATCH: 'SHA-512 checksum mismatch detected. Temporary file was deleted.',
        SIGNATURE_INVALID: 'Authenticode signature is missing or invalid. Temporary file was deleted.',
        SIGNATURE_VERIFIER_ERROR: 'Could not run Authenticode signature verification. Update aborted and temporary file deleted.',
        PUBLISHER_MISMATCH: 'Signer certificate does not match expected publisher. Update rejected.',
        TOCTOU_VERIFICATION_FAILED: 'Staged installer changed before launch; deleted and aborted.',
        INSTALL_FAILED_ROLLED_BACK: 'Installation did not complete. Temporary files were cleaned and the existing version remains intact.',
      },
      updateChannelReasons: {
        development: 'In-app auto-updater is disabled in unpackaged development builds.',
        'unsigned-rc':
          'Unsigned release-candidate build: in-app auto-update is strictly disabled until signed production releases are verified.',
        'msix-store':
          'Updates are managed exclusively by Microsoft Store (MSIX); in-app updater is disabled.',
        'package-manager':
          'Updates are managed by your system package manager; in-app updater is disabled.',
        'signed-release':
          'Signed release build: updates verify HTTPS release origin, SHA-512 digest, and Authenticode signature before installing.',
      },
      defaultTerminalPolicyTitle: 'Windows Default Terminal Delegation (MSIX / ITerminalHandoff)',
      msixIdentityLabel: 'MSIX Identity:',
      msixPackaged: 'Packaged (MSIX)',
      msixUnpackaged: 'Unpackaged / NSIS (Default Terminal requires MSIX)',
      defaultTerminalNoteVi: '',
      shortcutsTitle: 'Keyboard Shortcuts',
      shortcutNewTab: 'New Terminal Tab',
      shortcutClosePane: 'Close Active Pane',
      shortcutSplitVertical: 'Split Right (Vertical)',
      shortcutSplitHorizontal: 'Split Down (Horizontal)',
      shortcutCommandPalette: 'Command Palette',
      shortcutFind: 'Find in Terminal',
      shortcutToggleSidebar: 'Toggle Sidebar',
      shortcutToggleFocus: 'Toggle Focus Mode',
      shortcutToggleClean: 'Toggle Clean Mode',
      shortcutPreferences: 'Preferences',
      telemetryTitle: 'Runtime Telemetry (Real Measured Process Metrics)',
      metricWindowReady: 'Window Ready',
      metricProcessTreeRam: 'Process Tree RAM',
      metricActivePtys: 'Active PTYs',
      bytesStreamedLabel: 'Bytes streamed:',
      backpressurePausesLabel: 'Backpressure pauses:',
      ownedPidsLabel: 'Owned PIDs:',
      conptyRuntimeLabel: 'ConPTY Runtime:',
      ptyHostModeLabel: 'PTY Host:',
      ptyHostExternal: 'Independent Host (termi-pty-host.exe)',
      ptyHostFallback: 'In-process Fallback (node-pty)',
      ptyHostPidLabel: 'Host PID:',
      ptyHostBreakawayLabel: 'Job Breakaway:',
      refresh: 'Refresh',
    },
    extensions: {
      securityTitle: 'Two-Tier Secure Extensibility (Zero JS Eval)',
      securityDescPrefix: 'Termi NEVER executes third-party JavaScript in Node/Main or Renderer contexts. Tier 1 accepts declarative Zod v4',
      securityDescMid: 'bundles only. Tier 2 executes capability-gated WebAssembly (WASM) plugins inside isolated Worker threads with strict memory & timeout caps.',
      securityDescSuffix: '',
      tier1Title: 'Tier 1 — Declarative Community Packs',
      installedSuffix: 'installed',
      validateAndHash: 'Validate & Compute SHA-256',
      validationRejected: 'Validation rejected:',
      installValidatedPack: 'Install Validated Pack',
      installedMsgPrefix: 'Installed',
      installFailed: 'Install failed:',
      bytesUnit: 'bytes',
      countThemes: 'Themes',
      countWorkflows: 'Workflows',
      countCliSpecs: 'CLI Specs',
      countSnippets: 'Snippets',
      countSkills: 'Skills',
      uninstallAriaPrefix: 'Uninstall',
      tier2Title: 'Tier 2 — Capability-Gated WASM Sandbox Plugins',
      statusApproved: 'Approved',
      statusApprovalRequired: 'Approval Required',
      capabilitiesLabel: 'Capabilities',
      maxMemLabel: 'MaxMem',
      timeoutLabel: 'Timeout',
      validWasmLabel: 'Valid WASM',
      yes: 'YES',
      no: 'NO',
      approvePermissions: 'Approve Permissions',
      testInSandbox: 'Test in Sandbox',
      revoke: 'Revoke',
      blockedPrefix: 'Blocked:',
      builtinPlugins: {
        'termi.wasm.json-log-formatter': {
          name: 'JSON/Log Line Analyzer (WASM)',
          description:
            'Sandboxed WebAssembly block output analyzer that counts structured log lines inside bounded linear memory.',
        },
        'termi.wasm.status-telemetry': {
          name: 'Session Health Telemetry (WASM)',
          description:
            'Sandboxed WebAssembly status-bar widget computing deterministic session health score (0–100).',
        },
      },
      signedSdk: {
        sectionTitle: 'Signed Plugin Packs (SDK v2 · Ed25519 Fail-Closed)',
        sectionDesc:
          'Every external SDK v2 pack must carry a valid Ed25519 signature from a locally trusted publisher key plus verified SHA-256 asset digests. Zero public marketplace or silent bypasses.',
        publishersTitle: 'Local Trusted Publishers',
        publishersEmpty: 'No trusted publisher keys registered yet. Add an Ed25519 SPKI public key below.',
        publisherLabelPlaceholder: 'Publisher label (e.g. Internal Dev Team)',
        publisherPemPlaceholder: 'Paste Ed25519 SPKI public key PEM (-----BEGIN PUBLIC KEY-----)...',
        addPublisherBtn: 'Add Trusted Key',
        removePublisherAriaPrefix: 'Remove trusted publisher',
        publisherAddedMsg: 'Trusted Ed25519 publisher key saved locally.',
        publisherAddFailedPrefix: 'Could not add publisher key:',
        packInputPlaceholder: 'Paste signed .termi-pack.json (schemaVersion: 2) payload here...',
        verifySignedPackBtn: 'Verify Signature & Review Permissions',
        verifyRejectedPrefix: 'Verification rejected',
        installedPacksTitle: 'Installed Signed Packs',
        installedPacksEmpty: 'No signed SDK v2 packs installed yet.',
        runWasmBtn: 'Run in Sandbox',
        uninstallSignedAriaPrefix: 'Uninstall signed pack',
        installedSuccessPrefix: 'Installed signed pack',
        installRejectedPrefix: 'Installation blocked',
        riskLow: 'Low risk',
        riskSensitive: 'Sensitive',
        modalTitle: 'Approve Pack Permissions',
        modalSubtitle:
          'Signature and SHA-256 digests verified. Review the publisher fingerprint and requested capabilities before completing installation.',
        modalPublisherLabel: 'Publisher',
        modalFingerprintLabel: 'Ed25519 Fingerprint (SHA-256)',
        modalPackHashLabel: 'Pack SHA-256',
        modalPermissionsHeading: 'Requested Permissions',
        modalApproveBtn: 'Approve & Install',
        modalCancelBtn: 'Cancel',
        permissions: {
          'theme.register': {
            label: 'Register Themes',
            desc: 'Adds declarative JSON color themes (no code execution).',
          },
          'snippet.register': {
            label: 'Register Snippets',
            desc: 'Adds parameterized command templates for manual insertion.',
          },
          'keymap.register': {
            label: 'Register Keymaps',
            desc: 'Suggests declarative keyboard shortcut bindings.',
          },
          'wasm.execute': {
            label: 'Execute WASM Module',
            desc: 'Runs validated WebAssembly inside an isolated memory/timeout-bounded worker.',
          },
          'terminal.read_output': {
            label: 'Read Terminal Output Length',
            desc: 'Allows WASM host import to inspect bounded output length metadata.',
          },
          'terminal.transform_line': {
            label: 'Emit Line Transform Metric',
            desc: 'Allows WASM host import to emit structured numeric line transforms.',
          },
          'workspace.read_metadata': {
            label: 'Read Workspace Metadata Hash',
            desc: 'Allows WASM host import to read a hashed workspace identifier.',
          },
        },
        errors: {
          INVALID_JSON: 'Pack JSON could not be parsed.',
          PAYLOAD_TOO_LARGE: 'Pack exceeds the 4 MB safety size limit.',
          FORBIDDEN_KEY: 'Pack contains forbidden executable or unsafe keys.',
          PATH_TRAVERSAL: 'Unsafe asset path traversal detected and blocked.',
          INVALID_MANIFEST: 'Manifest failed strict v2 schema validation.',
          UNSIGNED_PACK: 'Pack has no Ed25519 signature block (fail-closed rejection).',
          UNSUPPORTED_SIGNATURE_ALGORITHM: 'Only Ed25519 signatures are accepted.',
          UNTRUSTED_PUBLISHER: 'Publisher public key is not in your local Trusted Publishers list.',
          KEY_ID_MISMATCH: 'Declared keyId does not match the Ed25519 public key fingerprint.',
          INVALID_SIGNATURE: 'Ed25519 signature verification failed (payload tampered or invalid key).',
          CHECKSUM_MISMATCH: 'Asset or WASM SHA-256 digest does not match the signed manifest.',
          PERMISSION_MISMATCH: 'Pack assets require permissions omitted from the manifest.',
          WASM_VALIDATION_FAILED: 'Embedded WASM binary failed WebAssembly validation.',
          PERMISSION_APPROVAL_REQUIRED: 'Explicit user permission approval is required before install.',
        },
      },
    },
    palette: {
      title: 'Command Palette',
      placeholder: 'Type a command, action, shell profile, or theme...',
      noMatches: 'No matching commands.',
    },
    common: {
      settingsRecoveredInvalidJson:
        'Corrupted settings.json detected (invalid JSON syntax). Backed up to {backup} and restored safe defaults.',
      settingsRecoveredInvalidSchema:
        'Invalid settings.json schema detected. Backed up to {backup} and restored safe defaults.',
      wasmFallbackBanner:
        'WASM VT engine (ghostty-vt.wasm) could not be loaded; fell back safely to WebGL2.',
      conptyFallbackBanner:
        'Bundled ConPTY could not be initialized ({reason}); fell back safely to Windows system ConPTY.',
      ptyHostReattachedBanner:
        'Reattached {count} live terminal session(s) from the independent PTY Host.',
      ptyHostCrashedBanner:
        'The PTY Host exited unexpectedly. Existing screen text is preserved; open a new tab to start a fresh host.',
      ptyHostFallbackBanner:
        'PTY Host unavailable ({reason}); running in-process fallback.',
      ptyHostRestartDisabledBanner:
        'OS credential encryption unavailable; cross-restart PTY reattachment is disabled (in-app reload still works).',
    },
    mcpGateway: {
      title: 'Local MCP Agent Gateway (Loopback)',
      subtitle:
        'Built-in Streamable HTTP MCP server strictly bound to 127.0.0.1 with DNS rebinding protection, per-agent RBAC, single-use SHA-256 command approval, and redacted audit logging.',
      statusRunning: 'Listening (127.0.0.1)',
      statusStopped: 'Stopped (Default Off)',
      enableLabel: 'Enable Local MCP Server',
      enableDesc:
        'Off by default. Exposes list_sessions, read_session_output, create_session, and send_command only on 127.0.0.1 with Bearer token authentication.',
      endpointLabel: 'Endpoint:',
      portLabel: 'Port (0 = auto):',
      applyPortBtn: 'Apply',
      persistTokenLabel: 'Persist tokens via OS safeStorage',
      persistTokenDesc:
        'When off, fresh CSPRNG Bearer tokens are generated on every server start. When on, tokens are encrypted with OS safeStorage (fail-closed).',
      safeStorageUnavailableNote:
        'OS credential encryption unavailable — tokens stay strictly in memory only.',
      securityNote:
        'Security: Bound exclusively to 127.0.0.1 (no LAN exposure), validates Host/Origin against DNS rebinding, strips OSC 52/OSC 8/CSI/Kitty escapes, and marks terminal output as untrusted data.',
      openInAiHubBtn: 'Manage in AI Hub → MCP',
      agentsTitle: 'Registered Local Agents & Permissions',
      addAgentPlaceholder: 'Agent name (e.g. Claude Code, Codex CLI)',
      addAgentBtn: 'Add Agent',
      roleLabel: 'Role',
      roles: {
        'read-only': 'Read-only (default)',
        'create-session': 'Read + Create session',
        'write-with-approval': 'Write with approval',
        'write-trusted': 'Write trusted (safe auto, risky approved)',
      },
      copyTokenBtn: 'Copy Token',
      copiedTokenLabel: 'Copied',
      rotateTokenBtn: 'Rotate',
      deleteAgentBtn: 'Remove',
      defaultBadge: 'default',
      pendingTitle: 'Pending Command Approvals',
      pendingEmpty: 'No pending commands waiting for approval.',
      modalTitle: 'Approve Agent Command',
      modalSubtitle:
        'An external local MCP agent requested executing a command in your terminal. Review every byte carefully before approving.',
      modalAgentLabel: 'Agent',
      modalSessionLabel: 'Session',
      modalCwdLabel: 'Directory',
      modalCommandLabel: 'Exact Command',
      modalRiskLabel: 'Risk',
      modalHashLabel: 'SHA-256 Approval Hash',
      modalExpiresIn: 'Expires in {sec}s (fail-closed)',
      riskLevels: {
        safe: 'Low Risk',
        caution: 'Caution',
        destructive: 'Destructive',
      },
      approveBtn: 'Approve & Execute',
      rejectBtn: 'Reject',
      auditTitle: 'MCP Gateway Audit Log (Redacted)',
      auditEmpty: 'No MCP agent requests recorded yet.',
      clearAuditBtn: 'Clear Log',
      refreshBtn: 'Refresh',
      auditColTime: 'Time',
      auditColAgent: 'Agent',
      auditColTool: 'Tool',
      auditColSession: 'Session',
      auditColCommand: 'Command',
      auditColDecision: 'Decision',
      auditColApprovedBy: 'Approved By',
      auditColHash: 'SHA-256',
      decisions: {
        allowed: 'Allowed',
        denied: 'Denied',
        approved: 'Approved',
        rejected: 'Rejected',
        expired: 'Expired',
      },
    },
    cockpit: {
      title: 'Multi-Agent Cockpit',
      subtitle:
        'Live OSC 7501 Program Status Protocol telemetry plus explicitly labeled heuristic fallback, grouped by workspace/project.',
      emptyState:
        'Emit OSC 7501 status updates or launch Claude Code / Codex CLI / Gemini CLI below to monitor parallel sessions.',
      groupByProject: 'Group by project',
      projectLabel: 'Project',
      ungroupedLabel: 'All Sessions',
      focusSession: 'Focus',
      notifyLabel: 'Desktop alerts (opt-in)',
      privacyLabel: 'Notification privacy mode',
      privacyDesc:
        'When enabled (default), OS notifications show only generic status labels and never include terminal output, commands, or secrets.',
      notifyOnErrorLabel: 'Notify on errors',
      trustModeLabel: 'OSC 7501 trust policy',
      trustModeDesc:
        'Controls which terminal sessions may emit OSC 7501 agent status metadata. Remote SSH sessions are blocked by default.',
      trustModes: {
        'local-only': 'Local sessions only (default)',
        'allow-remote': 'Allow remote SSH sessions',
        off: 'Disabled (ignore OSC 7501)',
      },
      reviewGitDiff: 'Review Git Diff',
      hideDiffDrawer: 'Hide Diff Drawer',
      statuses: {
        idle: 'Idle',
        running: 'Running',
        waiting_input: 'Waiting',
        done: 'Done',
        error: 'Error',
      },
      sources: {
        osc7501: 'OSC 7501',
        heuristic: 'Heuristic',
      },
      blockKinds: {
        permission: 'Permission',
        question: 'Question',
        auth: 'Auth',
      },
      settingsSectionTitle: 'Agent Status (OSC 7501) & Notification Privacy',
    },
    connections: {
      title: 'Connections Vault & Modern SSH',
      subtitle: 'Nested groups, centralized Keychain identities, multi-format import, FIDO2/certificates, and redacted local logs.',
      tabHosts: 'Hosts & Groups',
      tabIdentities: 'Keychain & Auth',
      tabLogs: 'Session Logs',
      groupsHeading: 'Group Tree',
      allHosts: 'All Hosts',
      newGroupBtn: 'New Group',
      groupNamePlaceholder: 'Group name (e.g. Cloud)',
      parentGroupRoot: 'Top-level (no parent)',
      defaultTagLabel: 'Default Tag',
      defaultIdentityLabel: 'Default Identity',
      defaultProxyPlaceholder: 'Default ProxyJump (optional)',
      defaultSnippetPlaceholder: 'Default startup snippet (optional)',
      saveGroupBtn: 'Save Group',
      deleteGroupBtn: 'Delete Group',
      searchPlaceholder: 'Search hosts, addresses, users...',
      filterAllTags: 'All environment tags',
      filterAllAuth: 'All auth methods',
      bulkToggle: 'Bulk Select',
      bulkExit: 'Exit Bulk Mode',
      bulkSelectedCount: '{count} selected',
      bulkMoveGroup: 'Move to Group',
      bulkAssignIdentity: 'Assign Identity',
      bulkDeleteBtn: 'Delete Selected',
      bulkConfirmDelete: 'Confirm Delete',
      addHostBtn: 'Add Host',
      importBtn: 'Import Hosts',
      hostAliasPlaceholder: 'Alias (e.g. api-prod)',
      hostNamePlaceholder: 'Hostname or IP',
      portPlaceholder: 'Port',
      userPlaceholder: 'Username override (optional)',
      keyPathPlaceholder: 'Private key path (optional)',
      certPathPlaceholder: 'SSH certificate path (optional)',
      proxyJumpPlaceholder: 'ProxyJump (optional)',
      saveHostBtn: 'Save Host',
      connectBtn: 'Connect',
      editBtn: 'Edit',
      deleteBtn: 'Delete',
      cancelBtn: 'Cancel',
      inheritedBadge: 'Inherited',
      overriddenBadge: 'Host Override',
      noHostsYet: 'No hosts configured yet. Add a host or import from SSH config, PuTTY, MobaXterm, or CSV.',
      importTitle: 'Multi-Format Host Importer',
      importFormatLabel: 'Source Format',
      importFormats: {
        'ssh-config': 'OpenSSH Config (~/.ssh/config)',
        'known-hosts': 'OpenSSH known_hosts',
        'putty-reg': 'PuTTY Registry File (.reg)',
        'putty-registry': 'PuTTY Windows Registry (Read-only)',
        mobaxterm: 'MobaXterm (.mobaconf / .mxtsession)',
        csv: 'CSV Spreadsheet (.csv)',
      },
      importContentPlaceholder: 'Paste file contents here or choose a local file...',
      importPickFileBtn: 'Choose File',
      importPreviewBtn: 'Preview Import',
      importApplyBtn: 'Apply Import',
      importOverwriteLabel: 'Update duplicate hosts',
      importValidHeading: 'Valid entries',
      importDuplicatesHeading: 'Duplicates',
      importSkippedHeading: 'Skipped entries',
      importKnownHostsHeading: 'Known hosts entries',
      importAppliedNotice: 'Imported {imported} host(s), updated {updated}, created {groups} group(s).',
      safeStorageOk: 'OS credential encryption (safeStorage) is active.',
      safeStorageUnavailable: 'OS credential encryption (safeStorage) is unavailable — secret storage is disabled (fail-closed).',
      safeStorageFailClosedHint: 'Secrets are never stored in plaintext or localStorage.',
      newIdentityBtn: 'New Identity',
      identityNamePlaceholder: 'Identity name (e.g. ops-ed25519)',
      identityUserPlaceholder: 'Default username',
      identityAuthLabel: 'Authentication Method',
      authTypes: {
        password: 'Password (encrypted)',
        'private-key': 'Private Key File',
        'fido2-sk': 'FIDO2 Security Key (sk-ssh-ed25519)',
        'ssh-certificate': 'SSH Certificate',
        agent: 'SSH Agent',
      },
      identityPasswordPlaceholder: 'Password (write-only, encrypted via OS safeStorage)',
      identityPassphrasePlaceholder: 'Key passphrase (write-only, encrypted)',
      identityFido2AlgoLabel: 'FIDO2 Algorithm',
      identityResidentLabel: 'Resident key (-O resident)',
      identityVerifyLabel: 'Require user verification (-O verify-required)',
      saveIdentityBtn: 'Save Identity',
      hasSecretBadge: 'Encrypted Secret Stored',
      noIdentitiesYet: 'No Keychain identities yet. Create one to share credentials across multiple hosts.',
      certInspectorTitle: 'SSH Certificate Inspector',
      certPathInputPlaceholder: 'Path to *-cert.pub certificate file',
      inspectCertBtn: 'Inspect Certificate',
      certPrincipalsLabel: 'Principals',
      certValidUntilLabel: 'Valid until',
      certKeyIdLabel: 'Key ID',
      certStatusLabels: {
        valid: 'Valid',
        'expiring-soon': 'Expiring Soon',
        expired: 'Expired',
        forever: 'No Expiry',
        unknown: 'Unknown',
      },
      fido2CardTitle: 'Windows OpenSSH & FIDO2 Capability',
      fido2VersionLabel: 'OpenSSH Version',
      fido2SkSupported: 'Supported (sk-ssh-ed25519)',
      fido2SkUnsupported: 'Not supported on this binary',
      fido2WebAuthnPresent: 'Windows WebAuthn API detected',
      fido2HardwareNote: 'Physical FIDO2 token testing status: UNVERIFIED (no hardware key attached).',
      recordLoggingToggle: 'Log session output locally',
    },
    sessionLogs: {
      title: 'Local Session Logs',
      localOnlyBadge: 'Local-Only · Zero Cloud Sync',
      recordActiveBtn: 'Record Active Session',
      stopActiveBtn: 'Stop Recording Active Session',
      noActiveSession: 'No active terminal session found.',
      encryptLabel: 'Encrypt at rest (AES-256-GCM + safeStorage)',
      encryptFailClosedError: 'Cannot enable encryption: OS safeStorage is unavailable.',
      retentionDaysLabel: 'Retention (days)',
      maxSizeMbLabel: 'Max total size (MB)',
      saveConfigBtn: 'Save Policy',
      enforceRetentionBtn: 'Clean Up Now',
      purgeAllBtn: 'Purge All Logs',
      confirmPurgeLabel: 'Confirm Purge',
      searchPlaceholder: 'Full-text search across redacted logs...',
      searchBtn: 'Search Logs',
      searchMatchesHeading: 'Search Matches',
      noLogsYet: 'No local session logs yet. Start recording an active session or enable logging on a host.',
      redactedBadge: '{count} redacted',
      encryptedBadge: 'AES-256-GCM',
      selectLogPrompt: 'Select a log file to inspect its redacted lines and bookmarks.',
      bookmarkLineBtn: 'Bookmark',
      bookmarkLabelPlaceholder: 'Bookmark label',
      bookmarksHeading: 'Bookmarks',
      noBookmarksYet: 'No bookmarks yet.',
      linePrefix: 'Line',
    },
    portForwarding: {
      tabTunnels: 'Port Forwarding',
      title: 'SSH Port Forwarding & Tunnels',
      subtitle: 'Managed Local (-L), Remote (-R), and Dynamic SOCKS5 (-D) tunnels powered by native Windows OpenSSH.',
      newTunnelBtn: 'New Tunnel',
      namePlaceholder: 'Tunnel name (e.g. db-tunnel)',
      selectHostPlaceholder: 'Select target host...',
      modeLabel: 'Forwarding Mode',
      modes: {
        local: 'Local Forward (-L)',
        remote: 'Remote Forward (-R)',
        dynamic: 'Dynamic SOCKS5 (-D)',
      },
      bindAddressLabel: 'Bind Address',
      bindWarning: 'Security warning: binding outside 127.0.0.1 exposes this tunnel port to your LAN or network.',
      localPortLabel: 'Local Port',
      remoteHostLabel: 'Target Host',
      remotePortLabel: 'Target Port',
      autoReconnectLabel: 'Bounded auto-reconnect on network drop (max 5 attempts)',
      saveTunnelBtn: 'Save Tunnel',
      startBtn: 'Start',
      stopBtn: 'Stop',
      deleteBtn: 'Delete',
      noTunnelsYet: 'No port forwarding rules yet. Create a Local, Remote, or Dynamic SOCKS5 tunnel above.',
      statuses: {
        stopped: 'Stopped',
        starting: 'Starting...',
        active: 'Active',
        reconnecting: 'Reconnecting',
        error: 'Error',
      },
      errors: {
        'port-in-use': 'Port is already in use (EADDRINUSE).',
        'auth-failed': 'SSH authentication failed (auto-retry stopped).',
        'connection-refused': 'Connection refused or host unreachable.',
        'network-dropped': 'Network connection dropped unexpectedly.',
        'host-key-failed': 'SSH host key verification failed (auto-retry stopped).',
        'config-invalid': 'Invalid tunnel or jump host configuration.',
        'proxy-failed': 'HTTP/SOCKS5 proxy handshake failed.',
        unknown: 'SSH tunnel exited unexpectedly.',
      },
      jumpWizardLabel: 'Jump Host Chain (ProxyJump)',
      jumpAddPlaceholder: 'Choose bastion host hop...',
      jumpAddBtn: 'Add Hop',
      jumpChainPrefix: 'Route',
      forwardAgentLabel: 'Enable SSH Agent Forwarding (ForwardAgent)',
      forwardAgentWarning: 'Security warning: a compromised remote server can misuse your local ssh-agent keys while connected.',
      proxyLabel: 'Upstream Proxy (Loopback Bridge)',
      proxyTypes: {
        none: 'Direct connection (no proxy)',
        http: 'HTTP CONNECT Proxy',
        socks5: 'SOCKS5 Proxy',
      },
      proxyHostPlaceholder: 'Proxy hostname or IP',
      proxyPortPlaceholder: 'Proxy port',
      proxyUserPlaceholder: 'Proxy username (optional)',
      proxyPassPlaceholder: 'Proxy password (write-only, safeStorage)',
      retryCounterLabel: 'Retry {attempts}/{max}',
    },
    dualSftp: {
      tabSftp: 'SFTP Files',
      title: 'Dual-Pane SFTP & Remote Editor',
      subtitle: 'Local ↔ Remote and Remote ↔ Remote transfers with resume, conflict detection, and safe memory-only sudo.',
      modeLocalRemote: 'Local ↔ Remote',
      modeRemoteRemote: 'Remote ↔ Remote',
      editorLabel: 'Remote Editor',
      editors: {
        default: 'System Default App',
        vscode: 'VS Code Editor',
        notepadpp: 'Notepad++ Editor',
      },
      localPaneTitle: 'Local Files',
      remotePaneTitle: 'Remote Host',
      selectHostPlaceholder: 'Select SSH host...',
      goUpBtn: 'Parent',
      refreshBtn: 'Refresh',
      newFolderPlaceholder: 'New folder name',
      newFolderBtn: 'Create Folder',
      renamePlaceholder: 'New name',
      renameBtn: 'Rename',
      deleteBtn: 'Delete',
      confirmDeleteBtn: 'Confirm Delete',
      cancelBtn: 'Cancel',
      transferBtn: 'Transfer',
      editRemoteBtn: 'Edit',
      symlinkBadge: 'symlink',
      emptyDirLabel: 'Directory is empty.',
      dropHint: 'Drag files between panes or drop local files here to queue.',
      queueHeading: 'Transfer Queue',
      clearFinishedBtn: 'Clear Finished',
      noTransfersYet: 'No active or queued transfers.',
      pauseBtn: 'Pause',
      resumeBtn: 'Resume',
      retryBtn: 'Retry',
      verifiedBadge: 'SHA-256 Verified',
      transferStatuses: {
        queued: 'Queued',
        running: 'Transferring',
        paused: 'Paused',
        resuming: 'Resuming',
        completed: 'Completed',
        failed: 'Failed',
        cancelled: 'Cancelled',
      },
      editSessionsHeading: 'Remote Edit Watchers',
      dirtyPromptTitle: 'Remote file changed locally',
      dirtyPromptDesc: 'Detected a saved change to "{file}". Upload back to the remote server?',
      uploadNowBtn: 'Check & Upload',
      reloadRemoteBtn: 'Reload Remote',
      closeEditBtn: 'Close & Clean Temp',
      conflictModalTitle: 'Remote File Conflict Detected',
      conflictModalDesc: 'The remote file changed on the server after you downloaded it. Silent overwrite was blocked.',
      conflictBaselineLabel: 'Original snapshot',
      conflictCurrentLabel: 'Current on server',
      overwriteBtn: 'Overwrite Server File',
      saveAsBtn: 'Save As New Path',
      saveAsPlaceholder: '/path/to/new-file.conf',
      sudoModalTitle: 'Save With Root Privileges (sudo)',
      sudoModalDesc: 'Permission denied. Enter your sudo password once (held strictly in memory, never logged or saved).',
      sudoPasswordPlaceholder: 'Sudo password (memory-only)',
      sudoSaveBtn: 'Save with sudo',
      openDualSftpBtn: 'Open Dual-Pane SFTP',
    },
    zeroSecret: {
      cardTitle: 'Zero-Secret Mode (External Password Managers)',
      globalToggleLabel: 'Enforce global Zero-Secret mode (block saving new local secrets)',
      globalActiveBadge: 'ZERO-SECRET ACTIVE',
      providersHeading: 'External CLI Providers',
      refreshProvidersBtn: 'Refresh Providers',
      providerNames: {
        onepassword: '1Password CLI (op)',
        bitwarden: 'Bitwarden CLI (bw)',
        keepassxc: 'KeePassXC CLI (keepassxc-cli)',
        wincred: 'Windows Credential Manager',
      },
      vaultStatuses: {
        ready: 'Ready',
        locked: 'Locked',
        'not-installed': 'Not Installed',
        unknown: 'Installed (check login)',
        unsupported: 'Unsupported OS',
      },
      testRefHeading: 'Test Secret Reference (memory-only, immediately zeroed)',
      testRefPlaceholder: 'op://Vault/Item/password or bw://item/password',
      testRefBtn: 'Test Reference',
      testOkMsg: 'Resolved cleanly via {provider} ({bytes} bytes, buffer zeroed).',
      storageModeLabel: 'Secret Storage',
      storageModes: {
        'safe-storage': 'Local OS safeStorage',
        'zero-secret': 'Zero-Secret Reference',
      },
      providerLabel: 'Provider',
      secretRefPlaceholder: 'op://vault/item/field | bw://item/password | keepassxc://path | wincred://target',
      keepassDbPlaceholder: 'Database path (e.g. C:\\Vault\\keys.kdbx)',
      zeroSecretBadge: 'ZERO-SECRET REF',
    },
    gitSync: {
      tabSync: 'Git Sync',
      title: 'Encrypted Private Git Sync',
      subtitle: 'Synchronize encrypted metadata (Groups, Hosts, non-secret Identities, Tunnels) via your own Git repository.',
      cryptoBadge: 'AES-256-GCM + Argon2id',
      gitMissingLabel: 'Git not found',
      remotePlaceholder: 'https://github.com/you/private-termi-sync.git or local bare repo path',
      branchPlaceholder: 'Branch (main)',
      saveConfigBtn: 'Save Config',
      checkRemoteBtn: 'Check Visibility',
      syncSettingsLabel: 'Include non-secret app settings snapshot',
      visibilityLabels: {
        public: 'PUBLIC REPOSITORY DETECTED',
        'private-or-auth-required': 'Private or Auth Required',
        unknown: 'Visibility Unknown — Verify Private',
        local: 'Local Bare Repository',
      },
      publicRepoWarning: 'Public repository warning: metadata (commit count, timing, entity IDs) will be exposed. Switch to a PRIVATE repository.',
      confirmFirstPushLabel: 'I confirm this remote destination is correct for the first push',
      confirmPublicRepoLabel: 'I understand the risks and explicitly confirm pushing to a PUBLIC repo',
      firstPushConfirmHint: 'Please check the first-push confirmation box before pushing to this remote.',
      passphrasePlaceholder: 'Encryption passphrase (memory-only, never saved)',
      passphraseRequiredMsg: 'Enter your encryption passphrase first.',
      syncNowBtn: 'Encrypt & Sync',
      savedMsg: 'Git Sync configuration saved.',
      syncOkMsg: 'Synced successfully ({hash}).',
      syncFailedMsg: 'Git Sync failed.',
      conflictDetectedMsg: 'Merge conflict detected — choose which version to keep below.',
      conflictResolvedMsg: 'Conflict resolved and synced.',
      lastSyncPrefix: 'Last sync',
      conflictsHeading: 'Sync Conflicts',
      localVersionLabel: 'Local',
      remoteVersionLabel: 'Remote',
      keepLocalBtn: 'Keep Local',
      keepRemoteBtn: 'Keep Remote',
      keepBothBtn: 'Keep Both',
      historyHeading: 'Sync Commit History',
      refreshHistoryBtn: 'Refresh',
      noHistoryYet: 'No sync commits yet.',
      restoreBtn: 'Restore',
      confirmRestoreBtn: 'Confirm Restore',
      restoreOkMsg: 'Restored configuration from {hash}.',
    },
    infraHub: {
      tabInfra: 'Infrastructure',
      title: 'Infrastructure Connection Hub',
      subtitle: 'Auto-discover WSL2, Docker/Compose, Podman, Kubernetes, Tailscale, and Hyper-V with isolated timeouts and raw-shell file browsing.',
      refreshBtn: 'Refresh',
      scanningLabel: 'Discovering infrastructure...',
      searchPlaceholder: 'Filter by name, group, or image...',
      allProvidersOption: 'All Sources',
      runningOnlyLabel: 'Running only',
      bulkToggleBtn: 'Bulk Select',
      bulkExitBtn: 'Exit Bulk',
      bulkOpenShellsBtn: 'Open Shells',
      bulkStartBtn: 'Start Selected',
      bulkStopBtn: 'Stop Selected',
      bulkConfirmStopBtn: 'Confirm Stop',
      unavailableToggleLabel: 'Unavailable sources',
      noNodesFound: 'No matching infrastructure resources discovered yet.',
      providerNames: {
        wsl: 'WSL2 Distros',
        docker: 'Docker & Compose',
        podman: 'Podman',
        kubernetes: 'Kubernetes',
        tailscale: 'Tailscale Mesh',
        hyperv: 'Hyper-V VMs',
      },
      providerStates: {
        ready: 'Ready',
        'not-installed': 'Not installed',
        'permission-required': 'Permission required',
        timeout: 'Timed out',
        error: 'Unavailable',
      },
      openShellBtn: 'Open Shell',
      openVsCodeBtn: 'VS Code',
      rawFilesBtn: 'Files',
      vsCodeOpenedMsg: 'Opened VS Code Remote: {uri}',
      vsCodeMissingMsg: 'VS Code CLI was not found on this machine.',
      rawFilesTitle: 'Raw-Shell File Browser (no SFTP)',
      rawFilesCloseBtn: 'Close',
      rawFilesPathPlaceholder: '/path/to/dir',
      rawFilesGoBtn: 'Go',
      rawFilesMkdirPlaceholder: 'New folder name',
      rawFilesMkdirBtn: 'New Folder',
      rawFilesUploadBtn: 'Upload File',
      rawFilesDownloadBtn: 'Download',
      rawFilesRenameBtn: 'Rename',
      rawFilesDeleteBtn: 'Delete',
      rawFilesConfirmDeleteBtn: 'Confirm',
      rawFilesSudoPromptTitle: 'Permission denied — retry with memory-only sudo',
      rawFilesSudoPasswordPlaceholder: 'Sudo password (never logged or saved)',
      rawFilesSudoRetryBtn: 'Upload with sudo',
      rawFilesEmptyDir: 'Directory is empty.',
      pathScriptsTitle: 'Ephemeral Session PATH Scripts',
      pathScriptsEnableLabel: 'Enable temporary PATH script injection for new sessions (default OFF)',
      pathScriptsPositionPrepend: 'Prepend to PATH',
      pathScriptsPositionAppend: 'Append to PATH',
      pathScriptsNamePlaceholder: 'Script name (e.g. my-helper.cmd)',
      pathScriptsContentPlaceholder: 'Script body...',
      pathScriptsSaveBtn: 'Add Script',
      pathScriptsDeleteBtn: 'Remove',
      pathScriptsEmpty: 'No session helper scripts configured.',
      pathScriptsHint: 'Scripts live strictly in a user-only temp directory and are deleted when the session closes or Termi exits.',
    },
  },
  vi: {
    nav: {
      workspace: 'Không gian làm việc',
      terminal: 'Terminal',
      commands: 'Thư viện lệnh',
      workflows: 'Tự động hóa',
      devtools: 'Công cụ lập trình',
      aiHub: 'Trung tâm AI',
      connections: 'Kết nối',
      sessions: 'Phiên đang chạy',
      shellProfiles: 'Cấu hình Shell',
      oscReady: 'Hỗ trợ OSC',
      nativePty: 'PTY nguyên bản',
    },
    badges: {
      admin: 'QUẢN TRỊ',
      readOnly: 'CHỈ ĐỌC',
      broadcast: 'NHẬP ĐỒNG LOẠT',
      markMode: 'CHỌN PHÍM',
      quake: 'QUAKE',
      zoomed: 'PHÓNG TO',
    },
    titlebar: {
      toggleSidebar: 'Ẩn/hiện thanh bên',
      newTab: 'Tab mới',
      newWindow: 'Cửa sổ mới',
      quakeMode: 'Bật/Tắt cửa sổ Quake',
      openAsAdmin: 'Mở với quyền Quản trị (Admin)',
      selectShellProfile: 'Chọn cấu hình Shell',
      installedShells: 'Shell đã cài đặt',
      defaultBadge: 'mặc định',
      splitVertical: 'Chia dọc sang phải',
      splitHorizontal: 'Chia ngang xuống dưới',
      commandsBtn: 'Lệnh nhanh',
      focusMode: 'Chế độ tập trung',
      settings: 'Cài đặt',
      closeTab: 'Đóng tab',
      exited: 'đã thoát',
      renameTab: 'Đổi tên Tab',
      tabColor: 'Màu Tab',
      clearTabColor: 'Xóa màu',
      duplicateTab: 'Nhân đôi Tab',
      moveTabNewWindow: 'Tách Tab sang cửa sổ mới',
      moveTabToWindow: 'Chuyển Tab sang',
      closeOtherTabs: 'Đóng các Tab khác',
      closeTabsRight: 'Đóng các Tab bên phải',
    },
    contextMenu: {
      copy: 'Sao chép',
      paste: 'Dán',
      search: 'Tìm trong Terminal',
      splitRight: 'Chia dọc sang phải',
      splitDown: 'Chia ngang xuống dưới',
      paneZoom: 'Phóng to / Thu gọn khung',
      duplicatePane: 'Nhân đôi khung',
      swapPane: 'Đổi vị trí khung',
      movePaneNewTab: 'Tách khung thành Tab mới',
      readOnly: 'Chế độ Chỉ đọc',
      broadcastInput: 'Nhập đồng loạt vào tất cả khung',
      markMode: 'Mark Mode (Chọn văn bản bằng phím)',
      copyLastOutput: 'Sao chép kết quả lệnh gần nhất',
      exportBuffer: 'Xuất nội dung Terminal ra tệp...',
      clearBuffer: 'Xóa màn hình đệm',
      openInExplorer: 'Mở thư mục hiện tại bằng Explorer',
    },
    modals: {
      multiLinePasteTitle: 'Cảnh báo dán nhiều dòng',
      multiLinePasteDesc:
        'Nội dung trong bảng tạm chứa nhiều dòng và có thể tự chạy lệnh ngay trong shell. Kiểm tra lại trước khi dán:',
      pasteAnyway: 'Vẫn dán',
      cancel: 'Hủy',
      osc52ReadTitle: 'Yêu cầu đọc bảng tạm (OSC 52)',
      osc52ReadDesc:
        'Một chương trình trong terminal đang yêu cầu đọc clipboard của bạn qua OSC 52. Hãy từ chối nếu bạn không hoàn toàn tin tưởng lệnh đang chạy.',
      deny: 'Từ chối',
      allowOnce: 'Cho phép 1 lần',
      tabSwitcherTitle: 'Chuyển nhanh Tab',
      tabSwitcherPlaceholder: 'Lọc tab đang mở theo tên hoặc thư mục...',
      settingsJsonTitle: 'Trình chỉnh sửa Settings JSON',
      settingsJsonDesc:
        'Chỉnh sửa trực tiếp tệp settings.json với kiểm tra lược đồ Zod v4 và ghi tệp nguyên tử an toàn.',
      formatJson: 'Định dạng JSON',
      saveJson: 'Kiểm tra & Lưu',
      savedJson: 'Đã lưu cấu hình và đồng bộ tất cả cửa sổ.',
      quitPromptTitle: 'Vẫn còn phiên terminal đang chạy',
      quitPromptDesc:
        'Hiện có {count} phiên đang hoạt động. Bạn muốn đóng toàn bộ phiên và thoát hẳn, hay giữ các phiên tiếp tục chạy nền cho tới khi hết thời gian chờ rảnh?',
      quitPromptRemember: 'Ghi nhớ lựa chọn của tôi (đổi lại bất cứ lúc nào trong Cài đặt)',
      quitCloseAll: 'Thoát & đóng toàn bộ phiên',
      quitKeepBackground: 'Giữ phiên chạy nền',
    },
    statusbar: {
      noSession: 'Chưa có phiên',
      idle: 'Sẵn sàng',
      secretSafe: 'Bảo vệ mật khẩu',
      alternateScreen: 'Màn hình thay thế',
      intellisenseOff: 'Tắt IntelliSense',
      nativePty: 'PTY nguyên bản',
      changeTheme: 'Đổi giao diện',
    },
    activity: {
      download: 'Đang tải xuống',
      install: 'Đang cài đặt',
      build: 'Đang biên dịch',
      test: 'Đang kiểm thử',
      git: 'Đang đồng bộ Git',
      running: 'Đang thực thi',
      paused: 'Tạm dừng',
      completed: 'Hoàn tất',
      failed: 'Lỗi mã',
    },
    settings: {
      title: 'Tùy chỉnh',
      close: 'Đóng cài đặt',
      navAriaLabel: 'Các mục cài đặt',
      tabAppearance: 'Giao diện & Chủ đề',
      tabTerminal: 'Terminal & Khởi động',
      tabProfiles: 'Hồ sơ Shell',
      tabKeybindings: 'Phím tắt',
      tabIntellisense: 'IntelliSense',
      tabSecurity: 'Tích hợp Windows & Bảo mật',
      tabDiagnostics: 'Chẩn đoán',
      tabExtensions: 'Gói & WASM',
      searchTabLabels: {
        appearance: 'Giao diện',
        terminal: 'Terminal',
        profiles: 'Hồ sơ',
        keybindings: 'Phím tắt',
        intellisense: 'IntelliSense',
        security: 'Bảo mật',
        extensions: 'Gói & WASM',
        diagnostics: 'Chẩn đoán',
      },
      searchIndex: {
        theme: 'Chủ đề & Studio Bảng màu',
        language: 'Ngôn ngữ (English / Tiếng Việt)',
        backdrop: 'Vật liệu nền cửa sổ (Mica/Acrylic)',
        focus: 'Chế độ tập trung / Tối giản / Giảm chuyển động',
        font: 'Phông chữ, Cỡ chữ & Ligatures',
        renderer: 'Bộ kết xuất Terminal (WebGL2 / WASM / DOM)',
        scrollback: 'Số dòng bộ đệm cuộn ngược',
        sixel: 'Ảnh nội tuyến Sixel / iTerm2',
        kitty: 'Giao thức bàn phím Kitty (CSI u)',
        tray: 'Giữ sẵn nền ở khay hệ thống (System Tray)',
        paste: 'Cảnh báo dán nhiều dòng & Chuột phải',
        quake: 'Phím tắt cửa sổ thả xuống Quake Mode',
        restore: 'Lưu bố cục cửa sổ & Khởi động',
        profiles: 'Tùy chỉnh riêng từng hồ sơ & Quyền Quản trị',
        keybindings: 'Trình chỉnh sửa phím tắt & Thao tác',
        intellisense: 'Chế độ IntelliSense, Gợi ý mờ & Tài liệu',
        dynamicSpecs: 'Lập chỉ mục CLI trên máy & Đồng bộ Spec',
        osc52: 'Chính sách đọc/ghi bảng tạm OSC 52',
        vtQueries: 'Chặn truy vấn VT nguy hiểm (CSI 21 t / DECRQSS)',
        explorer: 'Menu chuột phải Explorer ("Open in Termi")',
        cliShim: 'Trình khởi chạy CLI (`termi` trong User PATH)',
        defaultTerm: 'Chính sách Terminal mặc định (MSIX / ITerminalHandoff)',
        mcpGateway: 'Cổng Agent MCP cục bộ (Loopback RBAC)',
        osc7501: 'Trạng thái Agent OSC 7501 & Quyền riêng tư thông báo',
        extensions: 'Gói mở rộng & Plugin Sandbox WASM',
        diagnostics: 'Chẩn đoán RAM tiến trình, ConPTY & PID',
      },
      languageSection: 'Ngôn ngữ & Bản địa hóa',
      languageLabel: 'Ngôn ngữ giao diện',
      languageDesc:
        'Chỉ áp dụng cho giao diện điều khiển. Đầu ra terminal gốc, lệnh shell, mã gói và dấu vân tay khóa không bị dịch.',
      themesTitle: 'Chủ đề (Xem trước trực tiếp · Không ngắt PTY)',
      followSystem: 'Theo giao diện hệ thống',
      followSystemDesc:
        'Tự động chuyển giữa chủ đề tối và sáng theo thiết lập của hệ điều hành.',
      filterAll: 'Tất cả',
      filterDark: 'Tối',
      filterLight: 'Sáng',
      comparingPrevTheme: 'Đang so sánh chủ đề trước',
      holdAltCompare: 'Giữ Alt để so sánh',
      deleteCustomTheme: 'Xóa chủ đề tùy chỉnh',
      customStudioTitle: 'Studio Bảng màu OKLCH & Tương phản',
      customStudioDesc:
        'Tạo bảng màu OKLCH đồng đều tri giác kèm kiểm tra trực tiếp WCAG 2.2 AA, APCA Lc và mô phỏng mù màu (CVD).',
      customThemeNameAria: 'Tên chủ đề tùy chỉnh',
      customThemeAppearanceAria: 'Tông màu chủ đề tùy chỉnh',
      appearanceDark: 'Tối',
      appearanceLight: 'Sáng',
      colorBg: 'BG',
      colorFg: 'FG',
      colorAccent: 'Nhấn',
      generateApply: 'Tạo OKLCH & Áp dụng',
      autoThemeWallpaper: 'Từ ảnh nền',
      cvdSimulator: 'Mô phỏng thị giác màu (CVD)',
      cvdNone: 'Thị giác bình thường',
      cvdProtanopia: 'Mù màu đỏ (Protanopia)',
      cvdDeuteranopia: 'Mù màu lục (Deuteranopia)',
      cvdTritanopia: 'Mù màu lam (Tritanopia)',
      cvdGrayscale: 'Thang xám',
      adaptiveAmbientTitle: 'Tầng 2 — Giao diện phản ứng ngữ cảnh & Bố cục',
      scheduledSwitch: 'Tự động đổi Sáng/Tối theo giờ',
      scheduledSwitchDesc: 'Tự chuyển đổi giữa giao diện Sáng và Tối theo giờ hệ thống (0–23).',
      lightStartHourTitle: 'Giờ bắt đầu chế độ Sáng',
      darkStartHourTitle: 'Giờ bắt đầu chế độ Tối',
      uiDensity: 'Mật độ giao diện',
      densityCompact: 'Gọn',
      densityComfortable: 'Thoải mái',
      densitySpacious: 'Rộng rãi',
      tabLayout: 'Bố cục Tab',
      tabLayoutDesc: 'Chuyển giữa tab ngang truyền thống và tab dọc trong thanh bên.',
      tabLayoutHorizontal: 'Ngang',
      tabLayoutVertical: 'Thanh bên dọc',
      motionLevel: 'Mức độ chuyển động',
      motionFull: 'Đầy đủ',
      motionSubtle: 'Nhẹ (Mặc định)',
      motionOff: 'Tắt',
      zenMode: 'Chế độ Zen tối giản',
      zenModeDesc: 'Ẩn toàn bộ thanh công cụ để tập trung tuyệt đối vào terminal.',
      contextTinting: 'Nhấn màu ngữ cảnh & an toàn',
      contextTintingDesc: 'Viền màu tinh tế kèm nhãn [PROD]/[ADMIN]/[STAGING]/[WSL] dễ phân biệt cho CVD.',
      unfocusedDim: 'Làm dịu khung chia không chọn',
      tier3Title: 'Tầng 3 — Chuyển động & Nền động tự chọn (An toàn pin)',
      tier3PausedPrefix: 'Tạm dừng',
      tier3Ready: 'Sẵn sàng (0% GPU nghỉ)',
      cursorTrail: 'Vệt mượt con trỏ',
      cursorTrailDesc: 'Chỉ dựng hình khi con trỏ di chuyển, nghỉ ở 0% GPU khi đứng yên.',
      trailOff: 'Tắt (Mặc định)',
      trailWarp: 'Lướt nhanh',
      trailSweep: 'Quét mượt',
      trailTail: 'Đuôi sáng',
      trailRipple: 'Gợn sóng',
      ambientBackdrop: 'Nền động cục bộ (Ảnh / Video tắt tiếng)',
      ambientBackdropDesc: 'Chỉ nhận file cục bộ PNG/JPG/WEBP/GIF (<=8 MB) hoặc MP4/WebM (<=12 MB).',
      chooseMedia: 'Chọn tệp nền',
      clear: 'Xóa',
      contrastScrim: 'Lớp phủ tương phản bắt buộc',
      contrastScrimDesc: 'Giới hạn tối thiểu 55% để chữ luôn đạt chuẩn APCA/WCAG dễ đọc.',
      pauseOnBattery: 'Tạm dừng Tầng 3 khi dùng pin',
      pauseWhenUnfocused: 'Tạm dừng Tầng 3 khi mất tiêu điểm',
      modesTitle: 'Chế độ hiển thị, Vật liệu nền & Chuyển động',
      backdropMaterial: 'Vật liệu nền Windows 11',
      backdropMaterialDesc:
        'Hiệu ứng DWM Mica, Acrylic hoặc Tabbed nguyên bản (tự tắt ở Chế độ hiệu năng).',
      backdropNone: 'Màu đặc (Mặc định)',
      backdropMica: 'Windows 11 Mica',
      backdropAcrylic: 'Windows 11 Acrylic',
      backdropTabbed: 'Windows 11 Tabbed',
      retroEffect: 'Hiệu ứng màn hình CRT cổ điển',
      retroEffectDesc:
        'Lớp quét dòng CRT nhẹ tùy chọn (tự tắt khi bật Chế độ hiệu năng hoặc Giảm chuyển động).',
      cleanMode: 'Chế độ tối giản',
      cleanModeDesc: 'Ẩn thanh công cụ phụ và tiêu đề khung để tập trung hơn.',
      focusMode: 'Chế độ tập trung',
      focusModeDesc: 'Dành toàn bộ cửa sổ cho vùng hiển thị terminal.',
      reducedMotion: 'Giảm chuyển động',
      reducedMotionDesc: 'Tắt hiệu ứng chuyển tiếp, cuộn mượt và nhấp nháy con trỏ.',
      performanceMode: 'Chế độ hiệu năng',
      performanceModeDesc: 'Dùng bề mặt đặc không làm mờ để tối ưu tài nguyên.',
      surfaceOpacity: 'Độ trong suốt bề mặt',
      surfaceOpacityDesc: 'Điều chỉnh độ trong suốt lớp phủ (72% – 100%).',
      importExportTitle: 'Nhập / Xuất chủ đề (Chỉ JSON · Xuất ngoài chỉ đọc)',
      importPlaceholder: 'Dán JSON TermiTheme v1 hoặc JSON ColorSet kiểu Themer (shade0, shade7, accent0..accent7)...',
      validateImport: 'Kiểm tra & Nhập JSON',
      exportThemePack: 'Xuất gói .termi-theme.json',
      copiedThemePack: 'Đã chép .termi-theme.json',
      rollbackPack: 'Hoàn tác gói',
      exportTermiJson: 'Xuất JSON chủ đề Termi',
      copiedTermiJson: 'Đã sao chép JSON Termi',
      exportWtJson: 'Sao chép bảng màu Windows Terminal',
      copiedWtJson: 'Đã sao chép bảng màu Windows Terminal',
      resetPrefs: 'Đặt lại mặc định',
      importOkWithWarnings: 'Đã nhập và áp dụng chủ đề.',
      importOkClean: 'Đã xác thực, nhập và áp dụng chủ đề mà không ngắt các phiên đang chạy.',
      importFailed: 'Không thể nhập JSON chủ đề.',
      packImportedMsg: 'Đã nhập gói .termi-theme.json (dùng Hoàn tác gói để khôi phục 1 chạm).',
      generatedThemeOk: 'Đã tạo chủ đề OKLCH "{name}" (đạt chuẩn APCA Lc) mà không ngắt PTY.',
      extractedPaletteOk: 'Đã trích xuất bảng màu OKLCH "{name}" đạt tương phản APCA |Lc| >= 75.',
      failedLoadImage: 'Không thể tải ảnh',
      typographyTitle: 'Phông chữ, Con trỏ & Tương tác',
      fontFamily: 'Phông chữ Terminal',
      fontFamilyDesc: 'Sử dụng phông chữ monospace có sẵn trên máy; không đóng gói phông độc quyền.',
      fontSizeLabel: 'Cỡ chữ',
      fontWeightLigatures: 'Độ đậm chữ & Ligatures',
      fontWeightLigaturesDesc: 'Điều chỉnh độ đậm chữ và bật/tắt ghép ký tự lập trình trực tiếp (tự tắt ở Chế độ hiệu năng).',
      weightRegular: 'Thường',
      weightMedium: 'Vừa (500)',
      weightSemiBold: 'Hơi đậm (600)',
      weightBold: 'Đậm',
      lineHeight: 'Chiều cao dòng',
      cursorStyle: 'Kiểu con trỏ',
      cursorBar: 'Vạch dọc',
      cursorBlock: 'Khối',
      cursorUnderline: 'Gạch dưới',
      cursorBlink: 'Nhấp nháy con trỏ',
      cursorBlinkDesc: 'Nhấp nháy con trỏ khi đang chọn (tự tắt khi bật Giảm chuyển động).',
      renderingEngine: 'Bộ kết xuất đồ họa',
      renderingEngineDesc:
        'Standard WebGL2 là mặc định và hiện cho độ trễ phản hồi phím tương tác thấp hơn trên Windows; tự chuyển về DOM khi mất GPU.',
      rendererAuto: 'Tự động (WebGL2 → Dự phòng DOM)',
      rendererWebgl: 'WebGL2 GPU (Khuyên dùng)',
      rendererWasm: 'Lõi WASM hiệu năng cao (Thử nghiệm / Beta)',
      rendererDom: 'Chế độ DOM tiết kiệm RAM',
      scrollbackBuffer: 'Bộ đệm cuộn ngược',
      scrollbackBufferDesc:
        'Giá trị thấp hơn giúp giảm RAM cho từng phiên mà không làm gián đoạn shell đang chạy.',
      linesUnit: 'dòng',
      lowMemoryTag: 'Tiết kiệm RAM',
      defaultTag: 'Mặc định',
      copyOnSelect: 'Tự sao chép khi bôi đen',
      copyOnSelectDesc: 'Tự động đưa văn bản bôi đen trong terminal vào bảng tạm.',
      preWarmTray: 'Giữ sẵn nền ở khay hệ thống (System Tray)',
      preWarmTrayDesc:
        'Tùy chọn mở tức thì: đóng cửa sổ cuối sẽ ẩn Termi vào khay thay vì thoát (chọn khay hệ thống → Thoát để đóng hẳn).',
      keepSessionsBg: 'Giữ phiên chạy nền khi đóng ứng dụng',
      keepSessionsBgDesc:
        'Mặc định tắt. Khi bật, đóng Termi sẽ tách tiến trình PTY Host độc lập để shell và AI agent tiếp tục chạy cho tới khi hết thời gian chờ rảnh.',
      bgIdleTtl: 'Thời gian tự thoát PTY Host khi rảnh',
      bgIdleTtlDesc:
        'Tự động đóng PTY Host đang tách nền cùng toàn bộ shell còn lại sau khoảng thời gian này không có cửa sổ nào kết nối.',
      minutesUnit: 'phút',
      sixelImages: 'Ảnh nội tuyến Sixel / iTerm2 (Giới hạn RAM)',
      sixelImagesDesc:
        'Bật/tắt trực tiếp hiển thị đồ họa Sixel / iTerm2 với giới hạn chống DoS 4 MP / 32 MB (tự tắt ở Chế độ hiệu năng).',
      suspendHiddenTabs: 'Tạm dừng kết xuất GPU cho tab ẩn',
      suspendHiddenTabsDesc:
        'Giải phóng ngữ cảnh WebGL2 và bitmap ảnh Kitty khi tab ở nền để tiết kiệm VRAM (giữ nguyên bộ đệm cuộn ngược và shell đang chạy).',
      deepPsReadLine: 'Đồng bộ bộ đệm PowerShell sâu (PSReadLine)',
      deepPsReadLineDesc:
        'Hook tự chọn chỉ có hiệu lực theo phiên đồng bộ phím Lên/Xuống PowerShell qua OSC 633;P;BufferB64 (không sửa $PROFILE).',
      dynamicSpecsTitle: 'Tự lập chỉ mục CLI & PowerShell trên máy',
      dynamicSpecsDesc:
        'Quét an toàn các công cụ CLI trong danh sách cho phép (--help, shell: false) và PowerShell cmdlet kèm bộ đệm theo mtime.',
      indexLocalClis: 'Quét CLI trên máy',
      indexingLocalTools: 'Đang lập chỉ mục các công cụ CLI trên máy...',
      indexedToolsMsg: 'Đã lập chỉ mục {count} công cụ trên máy ({total} spec động đã lưu đệm).',
      communitySpecSyncTitle: 'Đồng bộ gói Spec / TLDR cộng đồng (Tự chọn)',
      communitySpecSyncDesc:
        'Tải gói JSON từ URL HTTPS do bạn chỉ định và xác thực toàn vẹn SHA-256 (không gọi mạng khi khởi động).',
      syncUrlPlaceholder: 'https://.../termi-specs-bundle.json',
      syncShaPlaceholder: 'Mã SHA-256 dự kiến (64 ký tự hex)',
      syncSpecBundle: 'Xác thực & Đồng bộ',
      verifyingBundleMsg: 'Đang xác thực mã SHA-256 của gói HTTPS...',
      syncedBundleMsg: 'Đã đồng bộ {name} v{version} ({count} spec, đã xác thực SHA-256).',
      syncRejectedMsg: 'Từ chối đồng bộ: {error}',
      intellisenseModeTitle: 'Chế độ IntelliSense',
      completionEngineMode: 'Chế độ bộ gợi ý lệnh',
      completionEngineModeDesc:
        'Tắt chỉ dùng hành vi shell gốc; Cơ bản gợi ý lệnh, cờ, đường dẫn & biến môi trường cục bộ; Thông minh bổ sung nhánh Git, script dự án và lịch sử đã lọc.',
      isModeSmart: 'Thông minh (Khuyên dùng)',
      isModeBasic: 'Cơ bản (Tĩnh & Đường dẫn)',
      isModeOff: 'Tắt (Chỉ Terminal gốc)',
      aiEnhancedNoticeLabel: 'Chế độ AI tăng cường (Giao diện tự chọn):',
      aiEnhancedNoticeDesc:
        'Mặc định tắt trong bản phát hành này. Tính năng gợi ý cục bộ không bao giờ gửi yêu cầu mạng hoặc AI.',
      uiSuggestionControlsTitle: 'Điều khiển giao diện & gợi ý',
      completionPopup: 'Cửa sổ gợi ý lệnh',
      completionPopupDesc:
        'Hiển thị danh sách gợi ý gọn ngay tại con trỏ (Tab để chèn, Esc để đóng, Ctrl+Space để mở).',
      inlineGhostText: 'Gợi ý mờ trực tiếp',
      inlineGhostTextDesc: 'Xem trước phần đuôi lệnh ngay tại con trỏ mà không tự thực thi.',
      parameterDocs: 'Tài liệu tham số',
      parameterDocsDesc: 'Hiển thị hướng dẫn ngắn về cách dùng và cờ bên cạnh danh sách gợi ý.',
      projectGitContext: 'Ngữ cảnh dự án & Git',
      projectGitContextDesc:
        'Đọc chỉ đọc nhánh .git và script trong package.json / pyproject.toml (không thực thi mã).',
      localCommandHistory: 'Lịch sử lệnh cục bộ',
      localCommandHistoryDesc:
        'Lịch sử đã lọc lưu riêng trên máy (không bao giờ lưu mật khẩu, khóa bí mật hoặc lệnh chứa token).',
      localHistoryStorageLabel: 'Kho lịch sử cục bộ',
      localHistoryStorageUnit: 'mục đã lọc',
      localHistoryCleared: 'Đã xóa lịch sử IntelliSense cục bộ.',
      localHistoryDesc: 'Chỉ lưu cục bộ trên ổ đĩa; không bao giờ tải lên mạng.',
      clearHistory: 'Xóa lịch sử',
      engineTelemetryTitle: 'Thông số bộ gợi ý (Thực đo)',
      queriesCached: 'Truy vấn (Đệm)',
      p50Latency: 'Độ trễ p50',
      p95Latency: 'Độ trễ p95',
      defaultProfileTitle: 'Hồ sơ mặc định, Khởi động & Chế độ Quake',
      defaultShellProfile: 'Hồ sơ Shell mặc định',
      defaultShellDesc: 'Tự động phát hiện từ các shell đã cài trên hệ thống.',
      systemDefault: 'Mặc định hệ thống',
      defaultWorkingDir: 'Thư mục làm việc mặc định',
      defaultWorkingDirDescPrefix: 'Để trống để bắt đầu tại',
      yourHomeDir: 'thư mục cá nhân của bạn',
      restoreLayout: 'Khôi phục bố cục làm việc',
      restoreLayoutDesc:
        'Mở lại các tab, khung chia, hồ sơ và thư mục khi khởi chạy (không khôi phục tiến trình đã tắt).',
      startupBehavior: 'Hành vi khi khởi chạy',
      startupBehaviorDesc:
        'Tùy chọn khôi phục nội dung sẽ lọc bí mật qua bộ che giấu của Termi trước khi ghi xuống đĩa.',
      startupFresh: 'Bắt đầu phiên mới',
      startupRestoreLayout: 'Khôi phục bố cục, Hồ sơ & CWD',
      startupRestoreLayoutBuffer: 'Khôi phục bố cục + Bộ đệm đã lọc bí mật',
      rightClickAction: 'Hành vi chuột phải',
      rightClickActionDesc:
        'Hiển thị menu ngữ cảnh kiểu Windows Terminal hoặc dán nhanh khi nhấp chuột phải.',
      rightClickContextMenu: 'Menu ngữ cảnh',
      rightClickQuickPaste: 'Sao chép / Dán nhanh',
      warnMultiLinePaste: 'Cảnh báo trước khi dán nhiều dòng',
      warnMultiLinePasteDesc:
        'Hiển thị bản xem trước trước khi dán văn bản nhiều dòng từ bảng tạm vào shell đang chạy.',
      bellStyle: 'Kiểu chuông báo Terminal',
      bellStyleDesc: 'Nháy viền trực quan, âm báo nhẹ hoặc tắt tiếng.',
      bellVisual: 'Nháy viền',
      bellAudible: 'Âm báo',
      bellNone: 'Tắt',
      quakeTitle: 'Cửa sổ thả xuống Quake Mode',
      quakeHeightSuffix: '% chiều cao',
      quakeDescPrefix: 'Cửa sổ terminal thả xuống từ cạnh trên màn hình (phím tắt toàn cục:',
      perProfileOverridesTitle: 'Tùy chỉnh riêng từng hồ sơ',
      noProfilesDiscovered: 'Chưa phát hiện hồ sơ shell nào.',
      profileDisplayName: 'Tên hiển thị',
      profileExecutablePrefix: 'Tệp thực thi:',
      profileCwdOverride: 'Thư mục khởi chạy riêng',
      profileCwdOverrideDesc: 'Để trống để kế thừa CWD mặc định toàn cục.',
      profileCwdPlaceholder: 'Ví dụ: C:\\Projects',
      profileRunAsAdmin: 'Chạy hồ sơ này với quyền Quản trị',
      profileRunAsAdminDesc:
        'Mở cửa sổ Termi riêng nâng quyền UAC (không bao giờ trộn PTY quyền cao vào cửa sổ thường).',
      profileColorScheme: 'Bảng màu riêng',
      profileFollowGlobalTheme: 'Theo chủ đề toàn cục',
      profileTabAccentColor: 'Màu nhấn Tab mặc định',
      profileFontSizeOverride: 'Cỡ chữ riêng',
      profileFontSizeOverrideDesc: 'Kiểu con trỏ và màu con trỏ riêng.',
      profileBgImage: 'Ảnh nền tùy chỉnh',
      profileBgImageDefaultDesc: 'Ảnh PNG/JPG/WEBP cục bộ đã xác thực an toàn CSP (tối đa 8 MB).',
      profileChooseBtn: 'Chọn ảnh...',
      profileRemoveBtn: 'Gỡ bỏ',
      profileResetBtn: 'Đặt lại tùy chỉnh hồ sơ',
      kbSearchPlaceholder: 'Tìm trong 34 thao tác & phím tắt Termi...',
      kbResetDefaults: 'Đặt lại mặc định',
      kbConflictDetected: 'Phát hiện xung đột phím tắt:',
      kbPressShortcut: 'Nhấn tổ hợp phím…',
      kbUnbound: 'Chưa gán',
      kbUnbindTitle: 'Gỡ phím tắt',
      kbCategories: {
        tabs: 'Tab',
        panes: 'Khung chia',
        navigation: 'Điều hướng',
        view: 'Hiển thị',
        edit: 'Chỉnh sửa',
        tools: 'Công cụ',
      },
      shellIntegrationTitle: 'Tích hợp Shell (Nền tảng IntelliSense)',
      shellIntegrationLabel: 'Tích hợp Shell theo phiên (OSC 133 / 633)',
      shellIntegrationDesc:
        'Theo dõi dấu nhắc, CWD và mã thoát riêng cho phiên hiện tại mà không sửa tệp cấu hình ($PROFILE, .bashrc, .zshrc).',
      windowsShellTitle: 'Tích hợp Windows Shell (Chỉ HKCU người dùng · Tự chọn & Hoàn tác sạch)',
      explorerContextMenu: 'Menu chuột phải Explorer ("Open in Termi")',
      explorerContextMenuDesc:
        'Chỉ ghi khóa HKCU cho thư mục. Gỡ cài đặt sẽ xóa sạch hoàn toàn; không bao giờ chạm HKLM hay Windows Terminal.',
      explorerRegisteredMsg: 'Đã đăng ký menu chuột phải Explorer theo người dùng (HKCU).',
      explorerRemovedMsg: 'Đã gỡ sạch menu chuột phải Explorer (HKCU).',
      explorerFailedMsg: 'Không thể cập nhật menu chuột phải Explorer.',
      cliPathShim: 'Cài lệnh `termi` vào User PATH',
      cliPathShimDesc:
        'Thêm `%LOCALAPPDATA%\\Termi\\bin\\termi.cmd` vào HKCU PATH, không xung đột với `wt.exe`.',
      cliShimInstalledPrefix: 'Đã cài termi.cmd tại',
      cliShimRemovedMsg: 'Đã gỡ termi.cmd và mục User PATH.',
      cliShimFailedMsg: 'Không thể cập nhật trình khởi chạy CLI.',
      openWinDefaultTerminal: 'Mở Cài đặt Terminal mặc định của Windows',
      openSettingsJson: 'Mở Settings JSON (Ctrl+Shift+,)',
      securityPostureTitle: 'Trạng thái bảo mật & Quyền riêng tư',
      securityRendererIsolation: 'Cô lập trình kết xuất:',
      securityIsolationActive: 'Đang bật (contextIsolation=true, sandbox=true, nodeIntegration=false)',
      securityIsolationUnknown: 'Chưa rõ',
      securityCredentialProtection: 'Bảo vệ khóa xác thực hệ điều hành:',
      securityChecking: 'Đang kiểm tra...',
      securityAvailable: 'Khả dụng',
      securityDisabled: 'Đã tắt',
      linuxKeyringRequiredHint:
        'Dịch vụ khóa bảo mật Linux (gnome-keyring hoặc KWallet) chưa khả dụng. Termi đã chặn cơ chế dự phòng không an toàn basic_text của Electron và từ chối lưu bí mật dạng văn bản thô. Hãy bật gnome-keyring hoặc KWallet để dùng lưu trữ khóa xác thực.',
      securityTelemetryLabel: 'Telemetry & Tải lên lịch sử:',
      securityTelemetryValue: 'Đã tắt (Thuần cục bộ)',
      securityShieldTitle: 'Lá chắn bảo mật Terminal 2026 (CWE-150)',
      osc52ReadPolicy: 'Chính sách đọc clipboard OSC 52',
      osc52ReadPolicyDesc:
        'Kiểm soát quyền ứng dụng trong terminal đọc bảng tạm qua OSC 52 (`?`). Mặc định: Từ chối.',
      osc52ReadDeny: 'Từ chối (Khuyên dùng)',
      osc52ReadAsk: 'Hỏi mỗi lần',
      osc52WritePolicy: 'Chính sách ghi clipboard OSC 52',
      osc52WritePolicyDesc:
        'Chỉ cho phép ghi vào bảng tạm qua OSC 52 khi cửa sổ Termi đang được focus trực tiếp.',
      osc52WriteFocused: 'Chỉ khi cửa sổ đang focus',
      osc52WriteDeny: 'Từ chối',
      blockDangerousQueries: 'Chặn truy vấn VT nguy hiểm (CSI 21 t / DECRQSS)',
      blockDangerousQueriesDesc:
        'Ngăn chặn vòng lặp echo tiêu đề/trạng thái và tấn công zero-click từ đầu ra không tin cậy.',
      kittyKeyboard: 'Giao thức bàn phím Kitty (CSI u)',
      kittyKeyboardDesc:
        'Hỗ trợ đầy đủ Shift+Enter, Ctrl+Shift+*, Neovim và các AI CLI hiện đại.',
      globalSearchPlaceholder: 'Tìm nhanh cài đặt...',
      updateIntegrityTitle: 'Toàn vẹn cập nhật & Kênh phát hành',
      updateChannelLabel: 'Kênh phát hành:',
      updateAutoUpdateLabel: 'Tự động cập nhật:',
      updateEnabled: 'Đang bật',
      updateDisabled: 'Đã tắt',
      updateUnknown: 'Chưa rõ',
      updateTrustedSource: 'Nguồn phát hành tin cậy:',
      updateReasonDisabledVi:
        'Tự động cập nhật bị tắt an toàn cho đến khi có chứng chỉ ký số công khai và xác thực toàn vẹn bản phát hành.',
      updateStatusLabel: 'Trạng thái:',
      updateAutoCheckLabel: 'Tự kiểm tra bản cập nhật (Tùy chọn)',
      updateAutoCheckDesc:
        'Chỉ hoạt động trên bản cài đặt độc lập đã ký số. Mặc định tắt để đảm bảo vận hành thuần cục bộ, không telemetry.',
      updateCheckBtn: 'Kiểm tra cập nhật',
      updateDownloadBtn: 'Tải bản cập nhật',
      updateInstallBtn: 'Cài đặt & Khởi động lại',
      updateVerifiedSignerLabel: 'Chữ ký đã xác thực:',
      updatePhases: {
        disabled: 'Đã tắt trên kênh này',
        idle: 'Sẵn sàng (kiểm tra thủ công)',
        checking: 'Đang kiểm tra bản cập nhật...',
        'up-to-date': 'Đã ở phiên bản mới nhất',
        available: 'Có bản cập nhật mới',
        downloading: 'Đang tải bản cập nhật...',
        verifying: 'Đang xác thực SHA-512 & chữ ký số...',
        ready: 'Đã xác thực & sẵn sàng cài đặt',
        installing: 'Đang mở trình cài đặt đã xác thực...',
        error: 'Đã từ chối bản cập nhật',
        'rolled-back': 'Đã khôi phục an toàn (giữ nguyên bản cũ)',
      },
      updateErrors: {
        UPDATE_DISABLED_CHANNEL: 'Cơ chế cập nhật trong ứng dụng bị khóa trên kênh phân phối này.',
        NETWORK_ERROR: 'Không thể kết nối tới nguồn phát hành. Phiên bản hiện tại không bị ảnh hưởng.',
        MANIFEST_INVALID: 'Tệp khai báo latest.yml không hợp lệ hoặc không an toàn nên đã bị từ chối.',
        ORIGIN_UNTRUSTED: 'Địa chỉ tải cập nhật nằm ngoài danh sách nguồn HTTPS tin cậy.',
        DOWNLOAD_INTERRUPTED: 'Quá trình tải bị gián đoạn hoặc thiếu dữ liệu. Đã xóa sạch tệp tạm.',
        SHA512_MISMATCH: 'Mã băm SHA-512 không khớp. Đã xóa sạch tệp tạm bị lỗi.',
        SIGNATURE_INVALID: 'Chữ ký số Authenticode bị thiếu hoặc không hợp lệ. Đã xóa tệp tạm.',
        SIGNATURE_VERIFIER_ERROR: 'Không thể chạy trình xác thực chữ ký Authenticode. Đã hủy cập nhật và xóa tệp tạm.',
        PUBLISHER_MISMATCH: 'Chứng thư người ký không khớp nhà phát hành dự kiến. Đã từ chối cập nhật.',
        TOCTOU_VERIFICATION_FAILED: 'Tệp cài đặt đã thay đổi trước khi chạy; đã xóa và hủy cài đặt.',
        INSTALL_FAILED_ROLLED_BACK: 'Cài đặt không hoàn tất. Đã dọn tệp tạm và giữ nguyên phiên bản đang hoạt động.',
      },
      updateChannelReasons: {
        development: 'Đã tắt cập nhật trong ứng dụng đối với bản chạy phát triển chưa đóng gói.',
        'unsigned-rc':
          'Bản thử nghiệm chưa ký số: tính năng tự cập nhật bị tắt hoàn toàn cho đến khi có bản phát hành ký số hợp lệ.',
        'msix-store':
          'Bản Microsoft Store (MSIX) do Microsoft Store tự ký số và cập nhật độc quyền; trình cập nhật trong ứng dụng đã được tắt.',
        'package-manager':
          'Cập nhật do trình quản lý gói hệ thống phụ trách; trình cập nhật trong ứng dụng đã được tắt.',
        'signed-release':
          'Bản phát hành đã ký số: mọi bản cập nhật đều bắt buộc kiểm tra nguồn HTTPS, SHA-512 và chữ ký Authenticode trước khi cài.',
      },
      defaultTerminalPolicyTitle: 'Ủy quyền Terminal mặc định trên Windows (MSIX / ITerminalHandoff)',
      msixIdentityLabel: 'Định danh MSIX:',
      msixPackaged: 'Đã đóng gói (MSIX)',
      msixUnpackaged: 'Chưa đóng gói / NSIS (Terminal mặc định yêu cầu MSIX)',
      defaultTerminalNoteVi:
        'Termi không bao giờ tự đặt làm terminal mặc định của Windows. Chỉ người dùng mới có thể chủ động chọn trong Cài đặt Windows.',
      shortcutsTitle: 'Phím tắt bàn phím',
      shortcutNewTab: 'Mở Tab Terminal mới',
      shortcutClosePane: 'Đóng khung đang chọn',
      shortcutSplitVertical: 'Chia dọc sang phải',
      shortcutSplitHorizontal: 'Chia ngang xuống dưới',
      shortcutCommandPalette: 'Bảng lệnh nhanh',
      shortcutFind: 'Tìm trong Terminal',
      shortcutToggleSidebar: 'Ẩn/hiện thanh bên',
      shortcutToggleFocus: 'Bật/tắt chế độ tập trung',
      shortcutToggleClean: 'Bật/tắt chế độ tối giản',
      shortcutPreferences: 'Tùy chỉnh',
      telemetryTitle: 'Thông số tiến trình thực tế',
      metricWindowReady: 'Cửa sổ sẵn sàng',
      metricProcessTreeRam: 'RAM cây tiến trình',
      metricActivePtys: 'PTY đang hoạt động',
      bytesStreamedLabel: 'Byte đã truyền:',
      backpressurePausesLabel: 'Lần tạm dừng điều tiết:',
      ownedPidsLabel: 'PID quản lý:',
      conptyRuntimeLabel: 'Môi trường ConPTY:',
      ptyHostModeLabel: 'Tiến trình PTY Host:',
      ptyHostExternal: 'Tiến trình độc lập (termi-pty-host.exe)',
      ptyHostFallback: 'Dự phòng nội tiến trình (node-pty)',
      ptyHostPidLabel: 'PID của Host:',
      ptyHostBreakawayLabel: 'Tách Job OS:',
      refresh: 'Làm mới',
    },
    extensions: {
      securityTitle: 'Khả năng mở rộng an toàn hai tầng (Không eval JS)',
      securityDescPrefix: 'Termi KHÔNG BAO GIỜ thực thi JavaScript bên thứ ba ở tiến trình Main hoặc Renderer. Tầng 1 chỉ chấp nhận gói khai báo Zod v4',
      securityDescMid: '. Tầng 2 chạy plugin WebAssembly (WASM) bị giới hạn quyền trong Worker riêng với hạn mức RAM và thời gian nghiêm ngặt.',
      securityDescSuffix: '',
      tier1Title: 'Tầng 1 — Gói cộng đồng khai báo',
      installedSuffix: 'đã cài',
      validateAndHash: 'Xác thực & Tính SHA-256',
      validationRejected: 'Từ chối xác thực:',
      installValidatedPack: 'Cài đặt gói hợp lệ',
      installedMsgPrefix: 'Đã cài',
      installFailed: 'Cài đặt thất bại:',
      bytesUnit: 'byte',
      countThemes: 'Chủ đề',
      countWorkflows: 'Quy trình',
      countCliSpecs: 'Spec CLI',
      countSnippets: 'Đoạn lệnh',
      countSkills: 'Kỹ năng',
      uninstallAriaPrefix: 'Gỡ cài đặt',
      tier2Title: 'Tầng 2 — Plugin Sandbox WASM giới hạn quyền',
      statusApproved: 'Đã duyệt',
      statusApprovalRequired: 'Cần phê duyệt',
      capabilitiesLabel: 'Quyền hạn',
      maxMemLabel: 'RAM tối đa',
      timeoutLabel: 'Giới hạn thời gian',
      validWasmLabel: 'WASM hợp lệ',
      yes: 'CÓ',
      no: 'KHÔNG',
      approvePermissions: 'Phê duyệt quyền',
      testInSandbox: 'Chạy thử trong Sandbox',
      revoke: 'Thu hồi',
      blockedPrefix: 'Bị chặn:',
      builtinPlugins: {
        'termi.wasm.json-log-formatter': {
          name: 'Bộ phân tích dòng JSON/Log (WASM)',
          description:
            'Bộ phân tích đầu ra khối lệnh chạy trong hộp cát WebAssembly giúp đếm các dòng nhật ký có cấu trúc trong bộ nhớ tuyến tính giới hạn.',
        },
        'termi.wasm.status-telemetry': {
          name: 'Đo sức khỏe phiên làm việc (WASM)',
          description:
            'Tiện ích thanh trạng thái chạy trong hộp cát WebAssembly tính điểm sức khỏe phiên xác định (0–100).',
        },
      },
      signedSdk: {
        sectionTitle: 'Gói Plugin có chữ ký (SDK v2 · Ed25519 khóa chặt)',
        sectionDesc:
          'Mọi gói SDK v2 bên ngoài bắt buộc phải có chữ ký Ed25519 hợp lệ từ khóa nhà phát hành tin cậy cục bộ và khớp mã băm SHA-256 cho toàn bộ tài sản. Không có chợ công khai hay cơ chế bỏ qua xác minh.',
        publishersTitle: 'Nhà phát hành tin cậy cục bộ',
        publishersEmpty: 'Chưa có khóa nhà phát hành tin cậy nào. Hãy thêm khóa công khai Ed25519 SPKI bên dưới.',
        publisherLabelPlaceholder: 'Nhãn nhà phát hành (ví dụ: Nhóm nội bộ)',
        publisherPemPlaceholder: 'Dán khóa công khai Ed25519 SPKI định dạng PEM...',
        addPublisherBtn: 'Thêm khóa tin cậy',
        removePublisherAriaPrefix: 'Gỡ nhà phát hành tin cậy',
        publisherAddedMsg: 'Đã lưu khóa công khai Ed25519 tin cậy trên máy.',
        publisherAddFailedPrefix: 'Không thể thêm khóa nhà phát hành:',
        packInputPlaceholder: 'Dán nội dung gói .termi-pack.json đã ký (phiên bản 2) tại đây...',
        verifySignedPackBtn: 'Xác minh chữ ký & Xem quyền',
        verifyRejectedPrefix: 'Từ chối xác minh',
        installedPacksTitle: 'Gói đã ký đang cài',
        installedPacksEmpty: 'Chưa có gói SDK v2 đã ký nào được cài đặt.',
        runWasmBtn: 'Chạy trong hộp cát',
        uninstallSignedAriaPrefix: 'Gỡ gói đã ký',
        installedSuccessPrefix: 'Đã cài đặt gói đã ký',
        installRejectedPrefix: 'Đã chặn cài đặt',
        riskLow: 'Rủi ro thấp',
        riskSensitive: 'Nhạy cảm',
        modalTitle: 'Phê duyệt quyền gói plugin',
        modalSubtitle:
          'Chữ ký và mã băm SHA-256 đã hợp lệ. Vui lòng kiểm tra dấu vân tay nhà phát hành và danh sách quyền trước khi hoàn tất cài đặt.',
        modalPublisherLabel: 'Nhà phát hành',
        modalFingerprintLabel: 'Dấu vân tay Ed25519 (SHA-256)',
        modalPackHashLabel: 'Mã băm gói SHA-256',
        modalPermissionsHeading: 'Các quyền yêu cầu',
        modalApproveBtn: 'Chấp thuận & Cài đặt',
        modalCancelBtn: 'Hủy bỏ',
        permissions: {
          'theme.register': {
            label: 'Đăng ký chủ đề màu',
            desc: 'Thêm bảng màu JSON khai báo (không thực thi mã).',
          },
          'snippet.register': {
            label: 'Đăng ký đoạn lệnh mẫu',
            desc: 'Thêm mẫu lệnh tham số hóa để chèn thủ công.',
          },
          'keymap.register': {
            label: 'Đăng ký phím tắt',
            desc: 'Đề xuất các tổ hợp phím tắt khai báo.',
          },
          'wasm.execute': {
            label: 'Thực thi mô-đun WASM',
            desc: 'Chạy WebAssembly đã kiểm tra trong tiến trình Worker cô lập, giới hạn bộ nhớ và thời gian.',
          },
          'terminal.read_output': {
            label: 'Đọc độ dài đầu ra terminal',
            desc: 'Cho phép mô-đun WASM đọc siêu dữ liệu độ dài đầu ra có giới hạn.',
          },
          'terminal.transform_line': {
            label: 'Xuất chỉ số biến đổi dòng',
            desc: 'Cho phép mô-đun WASM trả về giá trị biến đổi dòng dạng số.',
          },
          'workspace.read_metadata': {
            label: 'Đọc mã băm không gian làm việc',
            desc: 'Cho phép mô-đun WASM đọc định danh không gian làm việc đã băm.',
          },
        },
        errors: {
          INVALID_JSON: 'Không thể đọc cú pháp JSON của gói.',
          PAYLOAD_TOO_LARGE: 'Gói vượt quá giới hạn an toàn 4 MB.',
          FORBIDDEN_KEY: 'Gói chứa khóa thực thi hoặc khóa nguy hiểm bị cấm.',
          PATH_TRAVERSAL: 'Phát hiện đường dẫn tài sản vượt thư mục và đã bị chặn.',
          INVALID_MANIFEST: 'Bảng kê gói không đạt chuẩn kiểm tra lược đồ v2.',
          UNSIGNED_PACK: 'Gói thiếu chữ ký Ed25519 bắt buộc (từ chối an toàn).',
          UNSUPPORTED_SIGNATURE_ALGORITHM: 'Chỉ chấp nhận thuật toán chữ ký Ed25519.',
          UNTRUSTED_PUBLISHER: 'Khóa công khai nhà phát hành chưa có trong danh sách tin cậy cục bộ.',
          KEY_ID_MISMATCH: 'Mã định danh khóa không khớp dấu vân tay khóa công khai Ed25519.',
          INVALID_SIGNATURE: 'Xác minh chữ ký Ed25519 thất bại (gói đã bị chỉnh sửa hoặc khóa không hợp lệ).',
          CHECKSUM_MISMATCH: 'Mã băm SHA-256 của tài sản hoặc WASM không khớp bảng kê đã ký.',
          PERMISSION_MISMATCH: 'Tài sản trong gói yêu cầu quyền chưa được khai báo đầy đủ.',
          WASM_VALIDATION_FAILED: 'Tệp nhị phân WASM nhúng không đạt kiểm tra hợp lệ WebAssembly.',
          PERMISSION_APPROVAL_REQUIRED: 'Cần người dùng phê duyệt quyền tường minh trước khi cài đặt.',
        },
      },
    },
    palette: {
      title: 'Bảng lệnh nhanh',
      placeholder: 'Nhập lệnh, thao tác, hồ sơ shell hoặc chủ đề...',
      noMatches: 'Không tìm thấy lệnh phù hợp.',
    },
    common: {
      settingsRecoveredInvalidJson:
        'Phát hiện settings.json bị lỗi cú pháp JSON. Đã sao lưu vào {backup} và khôi phục mặc định an toàn.',
      settingsRecoveredInvalidSchema:
        'Cấu trúc settings.json không hợp lệ. Đã sao lưu vào {backup} và khôi phục mặc định an toàn.',
      wasmFallbackBanner:
        'Không thể tải lõi WASM VT (ghostty-vt.wasm); đã tự động chuyển về WebGL2 an toàn.',
      conptyFallbackBanner:
        'Không thể khởi tạo ConPTY đi kèm ({reason}); đã tự động chuyển về ConPTY hệ thống Windows an toàn.',
      ptyHostReattachedBanner:
        'Đã nối lại {count} phiên terminal đang chạy từ tiến trình PTY Host độc lập.',
      ptyHostCrashedBanner:
        'Tiến trình PTY Host đã thoát bất ngờ. Nội dung hiển thị cũ vẫn được giữ nguyên; mở tab mới để khởi chạy lại Host.',
      ptyHostFallbackBanner:
        'Không thể dùng PTY Host độc lập ({reason}); đang chạy chế độ dự phòng nội tiến trình.',
      ptyHostRestartDisabledBanner:
        'Không có mã hóa bảo mật OS; khôi phục phiên xuyên lần khởi động lại đã bị tắt (tải lại giao diện vẫn hoạt động).',
    },
    mcpGateway: {
      title: 'Cổng Agent MCP cục bộ (Loopback)',
      subtitle:
        'Máy chủ MCP Streamable HTTP tích hợp chỉ lắng nghe trên 127.0.0.1, chặn DNS rebinding, phân quyền RBAC theo agent, duyệt lệnh SHA-256 dùng một lần và nhật ký kiểm toán đã lọc bí mật.',
      statusRunning: 'Đang lắng nghe (127.0.0.1)',
      statusStopped: 'Đang tắt (Mặc định)',
      enableLabel: 'Bật máy chủ MCP cục bộ',
      enableDesc:
        'Mặc định tắt. Chỉ mở list_sessions, read_session_output, create_session và send_command trên 127.0.0.1 kèm xác thực Bearer token.',
      endpointLabel: 'Điểm cuối:',
      portLabel: 'Cổng (0 = tự động):',
      applyPortBtn: 'Áp dụng',
      persistTokenLabel: 'Lưu token qua OS safeStorage',
      persistTokenDesc:
        'Khi tắt, hệ thống sinh token CSPRNG mới mỗi lần khởi động máy chủ. Khi bật, token được mã hóa bằng OS safeStorage (fail-closed).',
      safeStorageUnavailableNote:
        'Không có mã hóa bảo mật OS — token chỉ được giữ trong bộ nhớ.',
      securityNote:
        'An ninh: Chỉ gắn vào 127.0.0.1 (không mở ra LAN), kiểm tra Host/Origin chống DNS rebinding, lọc bỏ chuỗi OSC 52/OSC 8/CSI/Kitty và đánh dấu đầu ra terminal là dữ liệu không tin cậy.',
      openInAiHubBtn: 'Quản lý tại AI Hub → MCP',
      agentsTitle: 'Danh sách Agent cục bộ & Phân quyền',
      addAgentPlaceholder: 'Tên agent (vd: Claude Code, Codex CLI)',
      addAgentBtn: 'Thêm Agent',
      roleLabel: 'Quyền hạn',
      roles: {
        'read-only': 'Chỉ đọc (mặc định)',
        'create-session': 'Đọc + Tạo phiên',
        'write-with-approval': 'Ghi cần duyệt lệnh',
        'write-trusted': 'Ghi tin cậy (an toàn tự chạy, rủi ro cần duyệt)',
      },
      copyTokenBtn: 'Sao chép token',
      copiedTokenLabel: 'Đã sao chép',
      rotateTokenBtn: 'Đổi token',
      deleteAgentBtn: 'Xóa',
      defaultBadge: 'mặc định',
      pendingTitle: 'Hàng đợi lệnh chờ duyệt',
      pendingEmpty: 'Không có lệnh nào đang chờ duyệt.',
      modalTitle: 'Phê duyệt lệnh từ Agent',
      modalSubtitle:
        'Một agent MCP cục bộ yêu cầu chạy lệnh trong terminal của bạn. Hãy kiểm tra kỹ toàn bộ nội dung trước khi phê duyệt.',
      modalAgentLabel: 'Tác nhân Agent',
      modalSessionLabel: 'Phiên',
      modalCwdLabel: 'Thư mục',
      modalCommandLabel: 'Lệnh chính xác',
      modalRiskLabel: 'Mức rủi ro',
      modalHashLabel: 'Mã băm phê duyệt SHA-256',
      modalExpiresIn: 'Hết hạn sau {sec}s (tự từ chối)',
      riskLevels: {
        safe: 'Rủi ro thấp',
        caution: 'Cần thận trọng',
        destructive: 'Có nguy cơ phá hủy',
      },
      approveBtn: 'Duyệt & Thực thi',
      rejectBtn: 'Từ chối',
      auditTitle: 'Nhật ký kiểm toán MCP Gateway (Đã lọc bí mật)',
      auditEmpty: 'Chưa ghi nhận yêu cầu nào từ agent MCP.',
      clearAuditBtn: 'Xóa nhật ký',
      refreshBtn: 'Làm mới',
      auditColTime: 'Thời gian',
      auditColAgent: 'Tác nhân Agent',
      auditColTool: 'Công cụ',
      auditColSession: 'Phiên',
      auditColCommand: 'Lệnh',
      auditColDecision: 'Quyết định',
      auditColApprovedBy: 'Người duyệt',
      auditColHash: 'Mã băm SHA-256',
      decisions: {
        allowed: 'Cho phép',
        denied: 'Từ chối quyền',
        approved: 'Đã duyệt',
        rejected: 'Đã bác bỏ',
        expired: 'Hết hạn',
      },
    },
    cockpit: {
      title: 'Bảng điều phối đa Agent',
      subtitle:
        'Trạng thái thời gian thực theo giao thức OSC 7501 kèm chế độ suy đoán được gắn nhãn rõ ràng, gom nhóm theo dự án/thư mục.',
      emptyState:
        'Phát tín hiệu OSC 7501 hoặc khởi chạy Claude Code / Codex CLI / Gemini CLI bên dưới để theo dõi song song nhiều phiên.',
      groupByProject: 'Gom theo dự án',
      projectLabel: 'Dự án',
      ungroupedLabel: 'Tất cả phiên',
      focusSession: 'Chuyển tới',
      notifyLabel: 'Thông báo hệ điều hành (tùy chọn)',
      privacyLabel: 'Chế độ riêng tư thông báo',
      privacyDesc:
        'Khi bật (mặc định), thông báo hệ điều hành chỉ hiển thị nhãn trạng thái chung, tuyệt đối không lộ đầu ra terminal, lệnh đang chạy hay bí mật.',
      notifyOnErrorLabel: 'Báo khi lỗi',
      trustModeLabel: 'Chính sách tin cậy OSC 7501',
      trustModeDesc:
        'Giới hạn phiên nào được phép gửi trạng thái agent qua OSC 7501. Phiên SSH/từ xa bị chặn mặc định.',
      trustModes: {
        'local-only': 'Chỉ phiên cục bộ (mặc định)',
        'allow-remote': 'Cho phép phiên SSH từ xa',
        off: 'Tắt (bỏ qua OSC 7501)',
      },
      reviewGitDiff: 'Xem Git Diff',
      hideDiffDrawer: 'Ẩn khung Diff',
      statuses: {
        idle: 'Đang chờ',
        running: 'Đang chạy',
        waiting_input: 'Chờ nhập',
        done: 'Hoàn tất',
        error: 'Lỗi',
      },
      sources: {
        osc7501: 'Tín hiệu OSC 7501',
        heuristic: 'Suy đoán',
      },
      blockKinds: {
        permission: 'Cấp quyền',
        question: 'Câu hỏi',
        auth: 'Xác thực',
      },
      settingsSectionTitle: 'Trạng thái Agent (OSC 7501) & Riêng tư thông báo',
    },
    connections: {
      title: 'Kho kết nối & Xác thực SSH hiện đại',
      subtitle: 'Nhóm lồng nhau, định danh Keychain tập trung, trình nhập đa định dạng, FIDO2/chứng chỉ và nhật ký phiên cục bộ đã lọc bí mật.',
      tabHosts: 'Máy chủ & Nhóm',
      tabIdentities: 'Keychain & Xác thực',
      tabLogs: 'Nhật ký phiên',
      groupsHeading: 'Cây nhóm',
      allHosts: 'Tất cả máy chủ',
      newGroupBtn: 'Nhóm mới',
      groupNamePlaceholder: 'Tên nhóm (ví dụ: Đám mây)',
      parentGroupRoot: 'Cấp cao nhất (không có nhóm cha)',
      defaultTagLabel: 'Thẻ mặc định',
      defaultIdentityLabel: 'Định danh mặc định',
      defaultProxyPlaceholder: 'ProxyJump mặc định (tùy chọn)',
      defaultSnippetPlaceholder: 'Lệnh khởi động mặc định (tùy chọn)',
      saveGroupBtn: 'Lưu nhóm',
      deleteGroupBtn: 'Xóa nhóm',
      searchPlaceholder: 'Tìm máy chủ, địa chỉ, tài khoản...',
      filterAllTags: 'Mọi thẻ môi trường',
      filterAllAuth: 'Mọi kiểu xác thực',
      bulkToggle: 'Chọn hàng loạt',
      bulkExit: 'Thoát chọn hàng loạt',
      bulkSelectedCount: 'Đã chọn {count}',
      bulkMoveGroup: 'Chuyển nhóm',
      bulkAssignIdentity: 'Gán định danh',
      bulkDeleteBtn: 'Xóa mục đã chọn',
      bulkConfirmDelete: 'Xác nhận xóa',
      addHostBtn: 'Thêm máy chủ',
      importBtn: 'Nhập máy chủ',
      hostAliasPlaceholder: 'Bí danh (ví dụ: api-prod)',
      hostNamePlaceholder: 'Tên miền hoặc địa chỉ IP',
      portPlaceholder: 'Cổng',
      userPlaceholder: 'Ghi đè người dùng (tùy chọn)',
      keyPathPlaceholder: 'Đường dẫn khóa riêng (tùy chọn)',
      certPathPlaceholder: 'Đường dẫn chứng chỉ SSH (tùy chọn)',
      proxyJumpPlaceholder: 'ProxyJump (tùy chọn)',
      saveHostBtn: 'Lưu máy chủ',
      connectBtn: 'Kết nối',
      editBtn: 'Sửa',
      deleteBtn: 'Xóa',
      cancelBtn: 'Hủy',
      inheritedBadge: 'Kế thừa',
      overriddenBadge: 'Ghi đè tại máy chủ',
      noHostsYet: 'Chưa có máy chủ nào. Hãy thêm mới hoặc nhập từ cấu hình SSH, PuTTY, MobaXterm hoặc CSV.',
      importTitle: 'Trình nhập máy chủ đa định dạng',
      importFormatLabel: 'Định dạng nguồn',
      importFormats: {
        'ssh-config': 'Cấu hình OpenSSH (~/.ssh/config)',
        'known-hosts': 'Tệp OpenSSH known_hosts',
        'putty-reg': 'Tệp sổ đăng ký PuTTY (.reg)',
        'putty-registry': 'Sổ đăng ký Windows PuTTY (chỉ đọc)',
        mobaxterm: 'Tệp phiên MobaXterm (.mobaconf / .mxtsession)',
        csv: 'Bảng tính CSV (.csv)',
      },
      importContentPlaceholder: 'Dán nội dung tệp vào đây hoặc chọn tệp cục bộ...',
      importPickFileBtn: 'Chọn tệp',
      importPreviewBtn: 'Xem trước dữ liệu',
      importApplyBtn: 'Áp dụng nhập',
      importOverwriteLabel: 'Cập nhật máy chủ trùng lặp',
      importValidHeading: 'Mục hợp lệ',
      importDuplicatesHeading: 'Mục trùng lặp',
      importSkippedHeading: 'Mục bị bỏ qua',
      importKnownHostsHeading: 'Bản ghi known_hosts',
      importAppliedNotice: 'Đã nhập {imported} máy chủ, cập nhật {updated}, tạo {groups} nhóm.',
      safeStorageOk: 'Mã hóa thông tin xác thực hệ điều hành (safeStorage) đang hoạt động.',
      safeStorageUnavailable: 'Mã hóa hệ điều hành (safeStorage) không khả dụng — lưu bí mật bị từ chối (fail-closed).',
      safeStorageFailClosedHint: 'Bí mật tuyệt đối không được lưu thô hoặc trong localStorage.',
      newIdentityBtn: 'Định danh mới',
      identityNamePlaceholder: 'Tên định danh (ví dụ: ops-ed25519)',
      identityUserPlaceholder: 'Tên người dùng mặc định',
      identityAuthLabel: 'Phương thức xác thực',
      authTypes: {
        password: 'Mật khẩu (đã mã hóa)',
        'private-key': 'Tệp khóa riêng',
        'fido2-sk': 'Khóa bảo mật FIDO2 (sk-ssh-ed25519)',
        'ssh-certificate': 'Chứng chỉ SSH',
        agent: 'SSH Agent hệ thống',
      },
      identityPasswordPlaceholder: 'Mật khẩu (chỉ ghi, mã hóa qua safeStorage)',
      identityPassphrasePlaceholder: 'Cụm mật khẩu khóa (chỉ ghi, đã mã hóa)',
      identityFido2AlgoLabel: 'Thuật toán FIDO2',
      identityResidentLabel: 'Khóa lưu trên thiết bị (-O resident)',
      identityVerifyLabel: 'Yêu cầu xác minh người dùng (-O verify-required)',
      saveIdentityBtn: 'Lưu định danh',
      hasSecretBadge: 'Đã lưu bí mật mã hóa',
      noIdentitiesYet: 'Chưa có định danh Keychain nào. Hãy tạo một mục để dùng chung cho nhiều máy chủ.',
      certInspectorTitle: 'Trình kiểm tra chứng chỉ SSH',
      certPathInputPlaceholder: 'Đường dẫn tới tệp chứng chỉ *-cert.pub',
      inspectCertBtn: 'Kiểm tra chứng chỉ',
      certPrincipalsLabel: 'Chủ thể (Principals)',
      certValidUntilLabel: 'Hiệu lực tới',
      certKeyIdLabel: 'Mã khóa (Key ID)',
      certStatusLabels: {
        valid: 'Còn hiệu lực',
        'expiring-soon': 'Sắp hết hạn',
        expired: 'Đã hết hạn',
        forever: 'Không thời hạn',
        unknown: 'Không xác định',
      },
      fido2CardTitle: 'Khả năng Windows OpenSSH & FIDO2',
      fido2VersionLabel: 'Phiên bản OpenSSH',
      fido2SkSupported: 'Hỗ trợ gốc (sk-ssh-ed25519)',
      fido2SkUnsupported: 'Không hỗ trợ trên bản thực thi này',
      fido2WebAuthnPresent: 'Đã phát hiện Windows WebAuthn API',
      fido2HardwareNote: 'Kiểm thử khóa phần cứng FIDO2 thật: CHƯA XÁC MINH (chưa cắm khóa phần cứng).',
      recordLoggingToggle: 'Ghi nhật ký phiên cục bộ',
    },
    sessionLogs: {
      title: 'Nhật ký phiên cục bộ',
      localOnlyBadge: 'Chỉ cục bộ · Không đồng bộ đám mây',
      recordActiveBtn: 'Ghi phiên đang mở',
      stopActiveBtn: 'Dừng ghi phiên đang mở',
      noActiveSession: 'Không tìm thấy phiên terminal đang hoạt động.',
      encryptLabel: 'Mã hóa khi lưu trữ (AES-256-GCM + safeStorage)',
      encryptFailClosedError: 'Không thể bật mã hóa: safeStorage hệ điều hành không khả dụng.',
      retentionDaysLabel: 'Lưu giữ (ngày)',
      maxSizeMbLabel: 'Dung lượng tối đa (MB)',
      saveConfigBtn: 'Lưu chính sách',
      enforceRetentionBtn: 'Dọn dẹp ngay',
      purgeAllBtn: 'Xóa sạch nhật ký',
      confirmPurgeLabel: 'Xác nhận xóa',
      searchPlaceholder: 'Tìm kiếm toàn văn trong nhật ký đã lọc...',
      searchBtn: 'Tìm nhật ký',
      searchMatchesHeading: 'Kết quả khớp',
      noLogsYet: 'Chưa có nhật ký phiên nào. Hãy bật ghi phiên đang mở hoặc bật trên từng máy chủ.',
      redactedBadge: 'Đã che {count} bí mật',
      encryptedBadge: 'Đã mã hóa AES-256-GCM',
      selectLogPrompt: 'Chọn một tệp nhật ký để xem nội dung đã che bí mật và dấu trang.',
      bookmarkLineBtn: 'Đánh dấu',
      bookmarkLabelPlaceholder: 'Nhãn dấu trang',
      bookmarksHeading: 'Dấu trang',
      noBookmarksYet: 'Chưa có dấu trang nào.',
      linePrefix: 'Dòng',
    },
    portForwarding: {
      tabTunnels: 'Chuyển tiếp cổng',
      title: 'Chuyển tiếp cổng SSH & Đường hầm',
      subtitle: 'Quản lý đường hầm cục bộ (-L), từ xa (-R) và SOCKS5 động (-D) chạy trên OpenSSH gốc của Windows.',
      newTunnelBtn: 'Đường hầm mới',
      namePlaceholder: 'Tên đường hầm (ví dụ: db-tunnel)',
      selectHostPlaceholder: 'Chọn máy chủ đích...',
      modeLabel: 'Chế độ chuyển tiếp',
      modes: {
        local: 'Chuyển tiếp cục bộ (-L)',
        remote: 'Chuyển tiếp từ xa (-R)',
        dynamic: 'SOCKS5 động (-D)',
      },
      bindAddressLabel: 'Địa chỉ lắng nghe',
      bindWarning: 'Cảnh báo an ninh: lắng nghe ngoài 127.0.0.1 sẽ mở cổng đường hầm này ra mạng LAN hoặc bên ngoài.',
      localPortLabel: 'Cổng cục bộ',
      remoteHostLabel: 'Máy chủ đích',
      remotePortLabel: 'Cổng đích',
      autoReconnectLabel: 'Tự kết nối lại có giới hạn khi rớt mạng (tối đa 5 lần)',
      saveTunnelBtn: 'Lưu đường hầm',
      startBtn: 'Bật',
      stopBtn: 'Dừng',
      deleteBtn: 'Xóa',
      noTunnelsYet: 'Chưa có quy tắc chuyển tiếp cổng nào. Hãy tạo đường hầm cục bộ, từ xa hoặc SOCKS5 động.',
      statuses: {
        stopped: 'Đã dừng',
        starting: 'Đang khởi động...',
        active: 'Đang hoạt động',
        reconnecting: 'Đang nối lại',
        error: 'Lỗi',
      },
      errors: {
        'port-in-use': 'Cổng đã được sử dụng (EADDRINUSE).',
        'auth-failed': 'Xác thực SSH thất bại (đã dừng thử lại).',
        'connection-refused': 'Từ chối kết nối hoặc không chạm được máy chủ.',
        'network-dropped': 'Kết nối mạng bị ngắt đột ngột.',
        'host-key-failed': 'Xác minh khóa máy chủ SSH thất bại (đã dừng thử lại).',
        'config-invalid': 'Cấu hình đường hầm hoặc Jump Host không hợp lệ.',
        'proxy-failed': 'Bắt tay proxy HTTP/SOCKS5 thất bại.',
        unknown: 'Đường hầm SSH đã thoát bất thường.',
      },
      jumpWizardLabel: 'Chuỗi máy chủ nhảy (ProxyJump)',
      jumpAddPlaceholder: 'Chọn máy chủ trung gian...',
      jumpAddBtn: 'Thêm chặng',
      jumpChainPrefix: 'Lộ trình',
      forwardAgentLabel: 'Bật chuyển tiếp SSH Agent (ForwardAgent)',
      forwardAgentWarning: 'Cảnh báo bảo mật: máy chủ từ xa bị chiếm quyền có thể lạm dụng khóa trong ssh-agent cục bộ.',
      proxyLabel: 'Proxy trung gian (Cầu nối loopback)',
      proxyTypes: {
        none: 'Kết nối trực tiếp (không dùng proxy)',
        http: 'Proxy HTTP CONNECT',
        socks5: 'Proxy SOCKS5',
      },
      proxyHostPlaceholder: 'Tên miền hoặc IP proxy',
      proxyPortPlaceholder: 'Cổng proxy',
      proxyUserPlaceholder: 'Tài khoản proxy (tùy chọn)',
      proxyPassPlaceholder: 'Mật khẩu proxy (chỉ ghi, safeStorage)',
      retryCounterLabel: 'Thử lại {attempts}/{max}',
    },
    dualSftp: {
      tabSftp: 'Tệp SFTP',
      title: 'SFTP Hai khung & Sửa tệp từ xa',
      subtitle: 'Truyền Cục bộ ↔ Từ xa và Từ xa ↔ Từ xa hỗ trợ nối tiếp, phát hiện xung đột và nâng quyền sudo an toàn.',
      modeLocalRemote: 'Cục bộ ↔ Từ xa',
      modeRemoteRemote: 'Từ xa ↔ Từ xa',
      editorLabel: 'Trình soạn thảo',
      editors: {
        default: 'Ứng dụng mặc định hệ thống',
        vscode: 'Trình soạn thảo VS Code',
        notepadpp: 'Trình soạn thảo Notepad++',
      },
      localPaneTitle: 'Tệp cục bộ',
      remotePaneTitle: 'Máy chủ từ xa',
      selectHostPlaceholder: 'Chọn máy chủ SSH...',
      goUpBtn: 'Lên cấp',
      refreshBtn: 'Làm mới',
      newFolderPlaceholder: 'Tên thư mục mới',
      newFolderBtn: 'Tạo thư mục',
      renamePlaceholder: 'Tên mới',
      renameBtn: 'Đổi tên',
      deleteBtn: 'Xóa',
      confirmDeleteBtn: 'Xác nhận xóa',
      cancelBtn: 'Hủy',
      transferBtn: 'Truyền',
      editRemoteBtn: 'Sửa',
      symlinkBadge: 'liên kết',
      emptyDirLabel: 'Thư mục trống.',
      dropHint: 'Kéo tệp giữa hai khung hoặc thả tệp từ máy tính để xếp hàng truyền.',
      queueHeading: 'Hàng đợi truyền tệp',
      clearFinishedBtn: 'Xóa mục xong',
      noTransfersYet: 'Chưa có tác vụ truyền tệp nào.',
      pauseBtn: 'Tạm dừng',
      resumeBtn: 'Tiếp tục',
      retryBtn: 'Thử lại',
      verifiedBadge: 'Khớp SHA-256',
      transferStatuses: {
        queued: 'Đang chờ',
        running: 'Đang truyền',
        paused: 'Tạm dừng',
        resuming: 'Đang nối tiếp',
        completed: 'Hoàn tất',
        failed: 'Thất bại',
        cancelled: 'Đã hủy',
      },
      editSessionsHeading: 'Tệp từ xa đang theo dõi',
      dirtyPromptTitle: 'Tệp từ xa vừa được lưu cục bộ',
      dirtyPromptDesc: 'Phát hiện thay đổi mới trên "{file}". Bạn có muốn tải ngược lên máy chủ?',
      uploadNowBtn: 'Kiểm tra & Tải lên',
      reloadRemoteBtn: 'Tải lại từ máy chủ',
      closeEditBtn: 'Đóng & Xóa tệp tạm',
      conflictModalTitle: 'Phát hiện xung đột tệp từ xa',
      conflictModalDesc: 'Tệp trên máy chủ đã thay đổi sau khi bạn tải về. Đã chặn ghi đè im lặng.',
      conflictBaselineLabel: 'Trạng thái gốc',
      conflictCurrentLabel: 'Hiện tại trên máy chủ',
      overwriteBtn: 'Ghi đè bản mới',
      saveAsBtn: 'Lưu sang tên khác',
      saveAsPlaceholder: '/duong/dan/tep-moi.conf',
      sudoModalTitle: 'Lưu với quyền quản trị (sudo)',
      sudoModalDesc: 'Bị từ chối quyền ghi. Nhập mật khẩu sudo một lần (chỉ giữ tạm trong bộ nhớ, không lưu hay ghi log).',
      sudoPasswordPlaceholder: 'Mật khẩu sudo (chỉ trong bộ nhớ)',
      sudoSaveBtn: 'Lưu bằng sudo',
      openDualSftpBtn: 'Mở SFTP hai khung',
    },
    zeroSecret: {
      cardTitle: 'Chế độ Zero-Secret (Trình quản lý mật khẩu ngoài)',
      globalToggleLabel: 'Bắt buộc chế độ Zero-Secret toàn cục (chặn lưu bí mật cục bộ mới)',
      globalActiveBadge: 'ZERO-SECRET ĐANG BẬT',
      providersHeading: 'Nhà cung cấp CLI bên ngoài',
      refreshProvidersBtn: 'Làm mới nhà cung cấp',
      providerNames: {
        onepassword: '1Password CLI (op)',
        bitwarden: 'Bitwarden CLI (bw)',
        keepassxc: 'KeePassXC CLI (keepassxc-cli)',
        wincred: 'Trình quản lý thông tin xác thực Windows',
      },
      vaultStatuses: {
        ready: 'Sẵn sàng',
        locked: 'Đang khóa',
        'not-installed': 'Chưa cài đặt',
        unknown: 'Đã cài (kiểm tra đăng nhập)',
        unsupported: 'Không hỗ trợ HĐH',
      },
      testRefHeading: 'Kiểm tra tham chiếu bí mật (chỉ trong bộ nhớ, xóa ngay sau khi đọc)',
      testRefPlaceholder: 'op://Vault/Item/password hoặc bw://item/password',
      testRefBtn: 'Kiểm tra tham chiếu',
      testOkMsg: 'Phân giải thành công qua {provider} ({bytes} byte, đã xóa sạch bộ đệm).',
      storageModeLabel: 'Lưu trữ bí mật',
      storageModes: {
        'safe-storage': 'Khóa hệ điều hành (safeStorage)',
        'zero-secret': 'Tham chiếu Zero-Secret',
      },
      providerLabel: 'Nhà cung cấp',
      secretRefPlaceholder: 'op://vault/item/field | bw://item/password | keepassxc://path | wincred://target',
      keepassDbPlaceholder: 'Đường dẫn tệp (ví dụ C:\\Vault\\keys.kdbx)',
      zeroSecretBadge: 'THAM CHIẾU ZERO-SECRET',
    },
    gitSync: {
      tabSync: 'Đồng bộ Git',
      title: 'Đồng bộ Git riêng mã hóa',
      subtitle: 'Đồng bộ cấu hình đã mã hóa (Nhóm, Máy chủ, Định danh không chứa bí mật, Đường hầm) qua kho Git riêng của bạn.',
      cryptoBadge: 'AES-256-GCM + Argon2id',
      gitMissingLabel: 'Không tìm thấy Git',
      remotePlaceholder: 'https://github.com/ban/kho-rieng.git hoặc đường dẫn kho bare cục bộ',
      branchPlaceholder: 'Nhánh (main)',
      saveConfigBtn: 'Lưu cấu hình',
      checkRemoteBtn: 'Kiểm tra quyền riêng tư',
      syncSettingsLabel: 'Đồng bộ kèm cài đặt ứng dụng không nhạy cảm',
      visibilityLabels: {
        public: 'PHÁT HIỆN KHO CÔNG KHAI',
        'private-or-auth-required': 'Kho riêng tư hoặc cần xác thực',
        unknown: 'Chưa rõ trạng thái — Hãy xác minh kho riêng tư',
        local: 'Kho bare cục bộ',
      },
      publicRepoWarning: 'Cảnh báo kho công khai: siêu dữ liệu (số commit, thời điểm, mã thực thể) sẽ lộ ra ngoài. Nên chuyển sang kho RIÊNG TƯ.',
      confirmFirstPushLabel: 'Tôi xác nhận đúng kho đích cho lần đẩy đầu tiên',
      confirmPublicRepoLabel: 'Tôi hiểu rủi ro và vẫn xác nhận đẩy lên kho CÔNG KHAI',
      firstPushConfirmHint: 'Vui lòng đánh dấu xác nhận lần đẩy đầu tiên trước khi đồng bộ.',
      passphrasePlaceholder: 'Cụm mật khẩu mã hóa (chỉ giữ trong bộ nhớ, không lưu)',
      passphraseRequiredMsg: 'Vui lòng nhập cụm mật khẩu mã hóa trước.',
      syncNowBtn: 'Mã hóa & Đồng bộ',
      savedMsg: 'Đã lưu cấu hình đồng bộ Git.',
      syncOkMsg: 'Đã đồng bộ thành công ({hash}).',
      syncFailedMsg: 'Đồng bộ Git thất bại.',
      conflictDetectedMsg: 'Phát hiện xung đột gộp — vui lòng chọn phiên bản cần giữ bên dưới.',
      conflictResolvedMsg: 'Đã giải quyết xung đột và đồng bộ.',
      lastSyncPrefix: 'Lần đồng bộ cuối',
      conflictsHeading: 'Xung đột đồng bộ',
      localVersionLabel: 'Cục bộ',
      remoteVersionLabel: 'Từ xa',
      keepLocalBtn: 'Giữ bản cục bộ',
      keepRemoteBtn: 'Giữ bản từ xa',
      keepBothBtn: 'Giữ cả hai',
      historyHeading: 'Lịch sử commit đồng bộ',
      refreshHistoryBtn: 'Làm mới',
      noHistoryYet: 'Chưa có commit đồng bộ nào.',
      restoreBtn: 'Khôi phục',
      confirmRestoreBtn: 'Xác nhận khôi phục',
      restoreOkMsg: 'Đã khôi phục cấu hình từ {hash}.',
    },
    infraHub: {
      tabInfra: 'Hạ tầng',
      title: 'Trung tâm khám phá hạ tầng',
      subtitle: 'Tự động phát hiện WSL2, Docker/Compose, Podman, Kubernetes, Tailscale và Hyper-V với cô lập lỗi, timeout ngắn và duyệt tệp qua shell.',
      refreshBtn: 'Làm mới',
      scanningLabel: 'Đang quét hạ tầng...',
      searchPlaceholder: 'Lọc theo tên, nhóm hoặc image...',
      allProvidersOption: 'Tất cả nguồn',
      runningOnlyLabel: 'Chỉ đang chạy',
      bulkToggleBtn: 'Chọn hàng loạt',
      bulkExitBtn: 'Thoát chọn',
      bulkOpenShellsBtn: 'Mở nhiều shell',
      bulkStartBtn: 'Khởi động',
      bulkStopBtn: 'Dừng đã chọn',
      bulkConfirmStopBtn: 'Xác nhận dừng',
      unavailableToggleLabel: 'Nguồn không khả dụng',
      noNodesFound: 'Chưa phát hiện tài nguyên hạ tầng phù hợp.',
      providerNames: {
        wsl: 'Phân phối WSL2',
        docker: 'Bộ chứa Docker & Compose',
        podman: 'Podman (Bộ chứa)',
        kubernetes: 'Cụm Kubernetes',
        tailscale: 'Mạng Tailscale',
        hyperv: 'Máy ảo Hyper-V',
      },
      providerStates: {
        ready: 'Sẵn sàng',
        'not-installed': 'Chưa cài đặt',
        'permission-required': 'Thiếu quyền truy cập',
        timeout: 'Hết thời gian chờ',
        error: 'Không khả dụng',
      },
      openShellBtn: 'Mở shell',
      openVsCodeBtn: 'Mở VS Code',
      rawFilesBtn: 'Tệp',
      vsCodeOpenedMsg: 'Đã mở VS Code Remote: {uri}',
      vsCodeMissingMsg: 'Không tìm thấy VS Code trên máy này.',
      rawFilesTitle: 'Duyệt tệp qua shell thô (không cần SFTP)',
      rawFilesCloseBtn: 'Đóng',
      rawFilesPathPlaceholder: '/duong/dan/thu-muc',
      rawFilesGoBtn: 'Đi tới',
      rawFilesMkdirPlaceholder: 'Tên thư mục mới',
      rawFilesMkdirBtn: 'Tạo thư mục',
      rawFilesUploadBtn: 'Tải tệp lên',
      rawFilesDownloadBtn: 'Tải về',
      rawFilesRenameBtn: 'Đổi tên',
      rawFilesDeleteBtn: 'Xóa',
      rawFilesConfirmDeleteBtn: 'Xác nhận',
      rawFilesSudoPromptTitle: 'Từ chối quyền ghi — thử lại bằng sudo (chỉ trong bộ nhớ)',
      rawFilesSudoPasswordPlaceholder: 'Mật khẩu sudo (không lưu hay ghi log)',
      rawFilesSudoRetryBtn: 'Tải lên bằng sudo',
      rawFilesEmptyDir: 'Thư mục trống.',
      pathScriptsTitle: 'Script phiên chèn vào PATH tạm',
      pathScriptsEnableLabel: 'Bật chèn script vào PATH tạm cho phiên mới (mặc định TẮT)',
      pathScriptsPositionPrepend: 'Chèn đầu PATH',
      pathScriptsPositionAppend: 'Chèn cuối PATH',
      pathScriptsNamePlaceholder: 'Tên script (ví dụ: tro-giup.cmd)',
      pathScriptsContentPlaceholder: 'Nội dung script...',
      pathScriptsSaveBtn: 'Thêm script',
      pathScriptsDeleteBtn: 'Gỡ bỏ',
      pathScriptsEmpty: 'Chưa cấu hình script tiện ích phiên nào.',
      pathScriptsHint: 'Script chỉ nằm trong thư mục tạm quyền riêng người dùng và tự xóa sạch khi đóng phiên hoặc thoát Termi.',
    },
  },
};

export function useI18n(): UiMessages {
  const locale = useTermiStore((s) => s.settings.locale ?? 'en');
  return UI_MESSAGES[locale] ?? UI_MESSAGES.en;
}

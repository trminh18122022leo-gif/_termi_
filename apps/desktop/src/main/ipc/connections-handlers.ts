import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { app, dialog, ipcMain, type IpcMainInvokeEvent, type WebContents } from 'electron';
import { z } from 'zod';
import {
  ConnBulkActionSchema,
  ConnDeleteGroupSchema,
  ConnDeleteHostSchema,
  ConnDeleteIdentitySchema,
  ConnFido2KeygenExecuteSchema,
  ConnFido2KeygenPreviewSchema,
  ConnImportApplySchema,
  ConnImportPreviewSchema,
  ConnInspectCertSchema,
  ConnPrepareSshLaunchSchema,
  ConnReleaseSshRuntimeSchema,
  ConnResolveHostSchema,
  ConnUpsertGroupSchema,
  ConnUpsertHostSchema,
  ConnUpsertIdentitySchema,
  GitSyncCheckRemoteSchema,
  GitSyncListHistorySchema,
  GitSyncResolveConflictSchema,
  GitSyncRestoreCommitSchema,
  GitSyncRunSchema,
  GitSyncUpdateConfigSchema,
  InfraContainerBulkActionSchema,
  InfraOpenVsCodeSchema,
  IPC_CHANNELS,
  LogAddBookmarkSchema,
  LogClearSchema,
  LogReadSchema,
  LogRemoveBookmarkSchema,
  LogSearchSchema,
  LogSetSessionLoggingSchema,
  LogUpdateConfigSchema,
  PathScriptsDeleteSchema,
  PathScriptsUpdateConfigSchema,
  PathScriptsUpsertSchema,
  PfDeleteRuleSchema,
  PfStartRuleSchema,
  PfStopRuleSchema,
  PfUpsertRuleSchema,
  RawShellDeleteSchema,
  RawShellDownloadSchema,
  RawShellListDirSchema,
  RawShellMkdirSchema,
  RawShellRenameSchema,
  RawShellUploadSchema,
  SftpDualDeleteSchema,
  SftpDualEditIdSchema,
  SftpDualEditOpenSchema,
  SftpDualEditUploadSchema,
  SftpDualEnqueueTransferSchema,
  SftpDualListLocalSchema,
  SftpDualListRemoteSchema,
  SftpDualMkdirSchema,
  SftpDualRenameSchema,
  SftpDualTransferActionSchema,
  ZeroSecretSetGlobalModeSchema,
  ZeroSecretTestReferenceSchema,
} from '@termi/shared';
import {
  createFido2KeygenApproval,
  executeApprovedFido2Keygen,
  inspectSshCertificate,
  probeWindowsFido2Support,
  type TermiEcosystemServices,
} from '@termi/ecosystem';
import { isAuthorizedIpcOrigin } from '../startup-flags.js';

const PickFileFormatSchema = z.object({
  format: z.enum(['ssh-config', 'known-hosts', 'putty-reg', 'mobaxterm', 'csv']),
});

export function registerConnectionsIpcHandlers(deps: {
  isManagedWebContents: (wc: WebContents) => boolean;
  ecosystem: TermiEcosystemServices;
  isPackaged?: boolean;
  devServerUrl?: string;
  rendererHtmlPath?: string;
}): void {
  const expectedFileOriginPrefix = deps.rendererHtmlPath
    ? pathToFileURL(path.dirname(deps.rendererHtmlPath)).href
    : 'file://';

  const validateSender = (event: IpcMainInvokeEvent): void => {
    if (!deps.isManagedWebContents(event.sender)) {
      throw new Error('Unauthorized IPC sender: unknown webContents');
    }
    const frameUrl = event.senderFrame?.url ?? '';
    if (
      !isAuthorizedIpcOrigin({
        isPackaged: deps.isPackaged ?? app.isPackaged,
        devServerUrl: deps.devServerUrl,
        expectedFileOriginPrefix,
        frameUrl,
      })
    ) {
      throw new Error(`Unauthorized IPC origin: ${frameUrl}`);
    }
  };

  const handle = <T>(
    channel: string,
    fn: (event: IpcMainInvokeEvent, rawArg: unknown) => Promise<T> | T
  ) => {
    ipcMain.removeHandler(channel);
    ipcMain.handle(channel, async (event, rawArg) => {
      validateSender(event);
      return fn(event, rawArg);
    });
  };

  const conn = deps.ecosystem.connections;
  const pf = deps.ecosystem.portForwards;
  const dualSftp = deps.ecosystem.dualSftp;
  const logs = deps.ecosystem.sessionLogs;
  const policy = deps.ecosystem.policy;
  const zeroSecret = deps.ecosystem.zeroSecret;
  const gitSync = deps.ecosystem.gitSync;
  const infra = deps.ecosystem.infraDiscovery;
  const rawShell = deps.ecosystem.rawShellFiles;
  const pathScripts = deps.ecosystem.sessionPathScripts;

  // --- Connection Vault (Groups, Keychain Identities, Hosts, Bulk, Importers) ---
  handle(IPC_CHANNELS.CONN_GET_STATE, () => conn.getState());

  handle(IPC_CHANNELS.CONN_UPSERT_GROUP, (_e, rawArg) => {
    const req = ConnUpsertGroupSchema.parse(rawArg);
    const res = conn.upsertGroup(req);
    return { ...res, state: conn.getState() };
  });

  handle(IPC_CHANNELS.CONN_DELETE_GROUP, (_e, rawArg) => {
    const req = ConnDeleteGroupSchema.parse(rawArg);
    const res = conn.deleteGroup(req.groupId, req.mode);
    return { ...res, state: conn.getState() };
  });

  handle(IPC_CHANNELS.CONN_UPSERT_IDENTITY, (_e, rawArg) => {
    const req = ConnUpsertIdentitySchema.parse(rawArg);
    const res = conn.upsertIdentity(req);
    return { ...res, state: conn.getState() };
  });

  handle(IPC_CHANNELS.CONN_DELETE_IDENTITY, (_e, rawArg) => {
    const req = ConnDeleteIdentitySchema.parse(rawArg);
    const res = conn.deleteIdentity(req.identityId);
    return { ...res, state: conn.getState() };
  });

  handle(IPC_CHANNELS.CONN_UPSERT_HOST, (_e, rawArg) => {
    const req = ConnUpsertHostSchema.parse(rawArg);
    const res = conn.upsertHost(req);
    return { ...res, state: conn.getState() };
  });

  handle(IPC_CHANNELS.CONN_DELETE_HOST, (_e, rawArg) => {
    const req = ConnDeleteHostSchema.parse(rawArg);
    const res = conn.deleteHost(req.hostId);
    return { ...res, state: conn.getState() };
  });

  handle(IPC_CHANNELS.CONN_BULK_ACTION, (_e, rawArg) => {
    const req = ConnBulkActionSchema.parse(rawArg);
    const res = conn.bulkAction(req);
    return { ...res, state: conn.getState() };
  });

  handle(IPC_CHANNELS.CONN_RESOLVE_HOST, (_e, rawArg) => {
    const req = ConnResolveHostSchema.parse(rawArg);
    return conn.resolveHost(req.hostId);
  });

  handle(IPC_CHANNELS.CONN_IMPORT_PICK_FILE, async (_e, rawArg) => {
    const req = PickFileFormatSchema.parse(rawArg);
    const filterMap: Record<typeof req.format, Electron.FileFilter[]> = {
      'ssh-config': [{ name: 'SSH Config', extensions: ['config', 'txt', '*'] }],
      'known-hosts': [{ name: 'known_hosts', extensions: ['txt', '*'] }],
      'putty-reg': [{ name: 'PuTTY Registry Export', extensions: ['reg', 'txt'] }],
      mobaxterm: [{ name: 'MobaXterm Sessions', extensions: ['mobaconf', 'mxtsession', 'mxtsessions', 'ini'] }],
      csv: [{ name: 'CSV Files', extensions: ['csv', 'txt'] }],
    };
    const picked = await dialog.showOpenDialog({
      properties: ['openFile'],
      filters: filterMap[req.format],
    });
    if (picked.canceled || picked.filePaths.length === 0) {
      return { canceled: true as const, filePath: null };
    }
    return { canceled: false as const, filePath: picked.filePaths[0] };
  });

  handle(IPC_CHANNELS.CONN_IMPORT_PREVIEW, (_e, rawArg) => {
    const req = ConnImportPreviewSchema.parse(rawArg);
    return conn.previewImport(req);
  });

  handle(IPC_CHANNELS.CONN_IMPORT_APPLY, (_e, rawArg) => {
    const req = ConnImportApplySchema.parse(rawArg);
    const res = conn.applyImport(req);
    return { ...res, state: conn.getState() };
  });

  // --- FIDO2 & SSH Certificates ---
  handle(IPC_CHANNELS.CONN_PROBE_FIDO2, () => probeWindowsFido2Support());

  handle(IPC_CHANNELS.CONN_INSPECT_CERT, (_e, rawArg) => {
    const req = ConnInspectCertSchema.parse(rawArg);
    return inspectSshCertificate(req.certPath);
  });

  handle(IPC_CHANNELS.CONN_FIDO2_KEYGEN_PREVIEW, (_e, rawArg) => {
    const req = ConnFido2KeygenPreviewSchema.parse(rawArg);
    return createFido2KeygenApproval(policy, req);
  });

  handle(IPC_CHANNELS.CONN_FIDO2_KEYGEN_EXECUTE, (_e, rawArg) => {
    const req = ConnFido2KeygenExecuteSchema.parse(rawArg);
    return executeApprovedFido2Keygen(policy, req);
  });

  // --- Per-Host Local Session Logs ---
  handle(IPC_CHANNELS.LOG_GET_STATE, () => logs.getState());

  handle(IPC_CHANNELS.LOG_UPDATE_CONFIG, (_e, rawArg) => {
    const req = LogUpdateConfigSchema.parse(rawArg);
    const res = logs.updateConfig(req);
    return { ...res, state: logs.getState() };
  });

  handle(IPC_CHANNELS.LOG_SET_SESSION_LOGGING, (_e, rawArg) => {
    const req = LogSetSessionLoggingSchema.parse(rawArg);
    if (req.enabled) {
      const res = logs.startSessionLog(
        req.sessionId,
        req.hostId || req.sessionId,
        req.hostName || 'Local Session'
      );
      return { ...res, state: logs.getState() };
    }
    logs.stopSessionLog(req.sessionId);
    return { ok: true as const, data: null, state: logs.getState() };
  });

  handle(IPC_CHANNELS.LOG_READ, (_e, rawArg) => {
    const req = LogReadSchema.parse(rawArg);
    return logs.readLog(req.logId, { offsetLine: req.offsetLine, limitLines: req.limitLines });
  });

  handle(IPC_CHANNELS.LOG_SEARCH, (_e, rawArg) => {
    const req = LogSearchSchema.parse(rawArg);
    return logs.searchLogs(req.query, { hostId: req.hostId, maxMatches: req.maxMatches });
  });

  handle(IPC_CHANNELS.LOG_ADD_BOOKMARK, (_e, rawArg) => {
    const req = LogAddBookmarkSchema.parse(rawArg);
    const res = logs.addBookmark(req);
    return { ...res, state: logs.getState() };
  });

  handle(IPC_CHANNELS.LOG_REMOVE_BOOKMARK, (_e, rawArg) => {
    const req = LogRemoveBookmarkSchema.parse(rawArg);
    const removed = logs.removeBookmark(req.bookmarkId);
    return { ok: removed, state: logs.getState() };
  });

  handle(IPC_CHANNELS.LOG_CLEAR, (_e, rawArg) => {
    const req = LogClearSchema.parse(rawArg ?? {});
    const res = logs.clearLogs(req.hostId);
    return { ...res, state: logs.getState() };
  });

  handle(IPC_CHANNELS.LOG_ENFORCE_RETENTION, () => {
    const res = logs.enforceRetention();
    return { ...res, state: logs.getState() };
  });

  // --- Interactive SSH Launch Runtime (Jump Host -F & Proxy Bridge) ---
  handle(IPC_CHANNELS.CONN_PREPARE_SSH_LAUNCH, async (_e, rawArg) => {
    const req = ConnPrepareSshLaunchSchema.parse(rawArg);
    return pf.prepareInteractiveSshLaunch(req.hostId);
  });

  handle(IPC_CHANNELS.CONN_RELEASE_SSH_RUNTIME, async (_e, rawArg) => {
    const req = ConnReleaseSshRuntimeSchema.parse(rawArg);
    await pf.releaseInteractiveSshRuntime(req.runtimeId);
    return { ok: true };
  });

  // --- Port Forwarding Manager (-L / -R / -D) ---
  handle(IPC_CHANNELS.PF_GET_STATE, () => pf.getState());

  handle(IPC_CHANNELS.PF_UPSERT_RULE, (_e, rawArg) => {
    const req = PfUpsertRuleSchema.parse(rawArg);
    const res = pf.upsertRule(req);
    return { ...res, state: pf.getState() };
  });

  handle(IPC_CHANNELS.PF_DELETE_RULE, async (_e, rawArg) => {
    const req = PfDeleteRuleSchema.parse(rawArg);
    const res = await pf.deleteRule(req.ruleId);
    return { ...res, state: pf.getState() };
  });

  handle(IPC_CHANNELS.PF_START, async (_e, rawArg) => {
    const req = PfStartRuleSchema.parse(rawArg);
    const res = await pf.startTunnel(req.ruleId, {
      linkedSessionId: req.linkedSessionId,
    });
    return { ...res, snapshot: pf.getState() };
  });

  handle(IPC_CHANNELS.PF_STOP, async (_e, rawArg) => {
    const req = PfStopRuleSchema.parse(rawArg);
    await pf.stopTunnel(req.ruleId);
    return { ok: true, state: pf.getState() };
  });

  // --- Dual-Pane SFTP, Resumable Transfer Queue & Remote Edit ---
  handle(IPC_CHANNELS.SFTP_DUAL_GET_STATE, () => dualSftp.getState());

  handle(IPC_CHANNELS.SFTP_DUAL_LIST_LOCAL, (_e, rawArg) => {
    const req = SftpDualListLocalSchema.parse(rawArg ?? {});
    return dualSftp.listLocalDir(req.dirPath);
  });

  handle(IPC_CHANNELS.SFTP_DUAL_LIST_REMOTE, async (_e, rawArg) => {
    const req = SftpDualListRemoteSchema.parse(rawArg);
    return dualSftp.listRemoteDir({ hostId: req.hostId }, req.remotePath);
  });

  handle(IPC_CHANNELS.SFTP_DUAL_MKDIR, async (_e, rawArg) => {
    const req = SftpDualMkdirSchema.parse(rawArg);
    return dualSftp.mkdir({
      side: req.side,
      ref: req.side === 'remote' && req.hostId ? { hostId: req.hostId } : undefined,
      parentPath: req.parentPath,
      name: req.name,
    });
  });

  handle(IPC_CHANNELS.SFTP_DUAL_RENAME, async (_e, rawArg) => {
    const req = SftpDualRenameSchema.parse(rawArg);
    return dualSftp.rename({
      side: req.side,
      ref: req.side === 'remote' && req.hostId ? { hostId: req.hostId } : undefined,
      oldPath: req.oldPath,
      newName: req.newName,
    });
  });

  handle(IPC_CHANNELS.SFTP_DUAL_DELETE, async (_e, rawArg) => {
    const req = SftpDualDeleteSchema.parse(rawArg);
    return dualSftp.deleteEntry({
      side: req.side,
      ref: req.side === 'remote' && req.hostId ? { hostId: req.hostId } : undefined,
      targetPath: req.targetPath,
      isDir: req.isDir,
    });
  });

  handle(IPC_CHANNELS.SFTP_DUAL_ENQUEUE_TRANSFER, (_e, rawArg) => {
    const req = SftpDualEnqueueTransferSchema.parse(rawArg);
    const res = dualSftp.enqueueTransfer({
      kind: req.kind,
      sourceRef: req.sourceHostId ? { hostId: req.sourceHostId } : undefined,
      destRef: req.destHostId ? { hostId: req.destHostId } : undefined,
      sourcePath: req.sourcePath,
      destDir: req.destDir,
      fileName: req.fileName,
    });
    if (!res.ok) return { ok: false, error: res.error, state: dualSftp.getState() };
    return { ok: true, item: res.item, state: dualSftp.getState() };
  });

  handle(IPC_CHANNELS.SFTP_DUAL_TRANSFER_ACTION, async (_e, rawArg) => {
    const req = SftpDualTransferActionSchema.parse(rawArg);
    const res = await dualSftp.transferAction(req.action, req.transferId);
    return { ...res, state: dualSftp.getState() };
  });

  handle(IPC_CHANNELS.SFTP_DUAL_EDIT_OPEN, async (_e, rawArg) => {
    const req = SftpDualEditOpenSchema.parse(rawArg);
    const res = await dualSftp.openRemoteEdit({
      ref: { hostId: req.hostId },
      hostId: req.hostId,
      remotePath: req.remotePath,
      editor: req.editor,
      launchEditor: req.launchEditor,
    });
    return { ...res, state: dualSftp.getState() };
  });

  handle(IPC_CHANNELS.SFTP_DUAL_EDIT_UPLOAD, async (_e, rawArg) => {
    const req = SftpDualEditUploadSchema.parse(rawArg);
    const res = await dualSftp.uploadRemoteEdit({
      editId: req.editId,
      resolution: req.resolution,
      saveAsPath: req.saveAsPath,
      sudoPassword: req.sudoPassword,
    });
    return { ...res, state: dualSftp.getState() };
  });

  handle(IPC_CHANNELS.SFTP_DUAL_EDIT_RELOAD, async (_e, rawArg) => {
    const req = SftpDualEditIdSchema.parse(rawArg);
    const res = await dualSftp.reloadRemoteEdit(req.editId);
    return { ...res, state: dualSftp.getState() };
  });

  handle(IPC_CHANNELS.SFTP_DUAL_EDIT_CLOSE, async (_e, rawArg) => {
    const req = SftpDualEditIdSchema.parse(rawArg);
    await dualSftp.closeRemoteEdit(req.editId);
    return { ok: true, state: dualSftp.getState() };
  });

  // --- Zero-Secret External Password Managers (Prompt 15) ---
  handle(IPC_CHANNELS.ZERO_SECRET_GET_STATUS, async () => ({
    globalMode: conn.isZeroSecretGlobalMode(),
    providers: await zeroSecret.probeProviders(),
  }));

  handle(IPC_CHANNELS.ZERO_SECRET_SET_GLOBAL_MODE, async (_e, rawArg) => {
    const req = ZeroSecretSetGlobalModeSchema.parse(rawArg);
    conn.setZeroSecretGlobalMode(req.enabled);
    return {
      ok: true,
      globalMode: conn.isZeroSecretGlobalMode(),
      state: conn.getState(),
    };
  });

  handle(IPC_CHANNELS.ZERO_SECRET_PROBE_PROVIDERS, () => zeroSecret.probeProviders());

  handle(IPC_CHANNELS.ZERO_SECRET_TEST_REFERENCE, (_e, rawArg) => {
    const req = ZeroSecretTestReferenceSchema.parse(rawArg);
    return zeroSecret.testReference(req.reference, {
      keepassDbPath: req.keepassDbPath,
      keepassMasterPassword: req.keepassMasterPassword,
      keepassKeyFilePath: req.keepassKeyFilePath,
      bwSessionKey: req.bwSessionKey,
    });
  });

  // --- Encrypted Private Git Sync (Prompt 16) ---
  handle(IPC_CHANNELS.GIT_SYNC_GET_STATUS, () => gitSync.getStatus());

  handle(IPC_CHANNELS.GIT_SYNC_UPDATE_CONFIG, (_e, rawArg) => {
    const req = GitSyncUpdateConfigSchema.parse(rawArg);
    return gitSync.updateConfig(req);
  });

  handle(IPC_CHANNELS.GIT_SYNC_CHECK_REMOTE, (_e, rawArg) => {
    const req = GitSyncCheckRemoteSchema.parse(rawArg ?? {});
    return gitSync.checkRemoteVisibility(req.remoteUrl);
  });

  handle(IPC_CHANNELS.GIT_SYNC_RUN, async (_e, rawArg) => {
    const req = GitSyncRunSchema.parse(rawArg);
    const res = await gitSync.sync({
      passphrase: req.passphrase,
      confirmFirstPush: req.confirmFirstPush,
      confirmPublicRepo: req.confirmPublicRepo,
    });
    return { ...res, vaultState: conn.getState(), pfState: pf.getState() };
  });

  handle(IPC_CHANNELS.GIT_SYNC_RESOLVE_CONFLICT, async (_e, rawArg) => {
    const req = GitSyncResolveConflictSchema.parse(rawArg);
    const res = await gitSync.resolveConflict(req);
    return { ...res, vaultState: conn.getState(), pfState: pf.getState() };
  });

  handle(IPC_CHANNELS.GIT_SYNC_LIST_HISTORY, (_e, rawArg) => {
    const req = GitSyncListHistorySchema.parse(rawArg ?? {});
    return gitSync.listHistory(req.limit);
  });

  handle(IPC_CHANNELS.GIT_SYNC_RESTORE_COMMIT, async (_e, rawArg) => {
    const req = GitSyncRestoreCommitSchema.parse(rawArg);
    const res = await gitSync.restoreCommit(req);
    return { ...res, vaultState: conn.getState(), pfState: pf.getState() };
  });

  // --- Infrastructure Connection Hub (Prompt 17) ---
  handle(IPC_CHANNELS.INFRA_DISCOVER, () => infra.discover());

  handle(IPC_CHANNELS.INFRA_CONTAINER_BULK_ACTION, (_e, rawArg) => {
    const req = InfraContainerBulkActionSchema.parse(rawArg);
    return infra.runContainerBulkAction(req);
  });

  handle(IPC_CHANNELS.INFRA_OPEN_VSCODE, (_e, rawArg) => {
    const req = InfraOpenVsCodeSchema.parse(rawArg);
    return infra.openInVsCode(req.node, req.remotePath);
  });

  // --- Raw-Shell File Browser (Docker/Podman/WSL, no SFTP) ---
  handle(IPC_CHANNELS.RAW_SHELL_LIST_DIR, (_e, rawArg) => {
    const req = RawShellListDirSchema.parse(rawArg);
    return rawShell.listDir(req.target, req.dirPath);
  });

  handle(IPC_CHANNELS.RAW_SHELL_MKDIR, (_e, rawArg) => {
    const req = RawShellMkdirSchema.parse(rawArg);
    return rawShell.mkdir(req.target, req.parentPath, req.name);
  });

  handle(IPC_CHANNELS.RAW_SHELL_RENAME, (_e, rawArg) => {
    const req = RawShellRenameSchema.parse(rawArg);
    return rawShell.rename(req.target, req.oldPath, req.newName);
  });

  handle(IPC_CHANNELS.RAW_SHELL_DELETE, (_e, rawArg) => {
    const req = RawShellDeleteSchema.parse(rawArg);
    return rawShell.deleteEntry(req.target, req.targetPath, req.isDir);
  });

  handle(IPC_CHANNELS.RAW_SHELL_UPLOAD, (_e, rawArg) => {
    const req = RawShellUploadSchema.parse(rawArg);
    return rawShell.uploadFile(req.target, req.localPath, req.remotePath, req.sudoPassword);
  });

  handle(IPC_CHANNELS.RAW_SHELL_DOWNLOAD, (_e, rawArg) => {
    const req = RawShellDownloadSchema.parse(rawArg);
    return rawShell.downloadFile(req.target, req.remotePath, req.localPath);
  });

  handle(IPC_CHANNELS.RAW_SHELL_PICK_UPLOAD_FILE, async () => {
    const picked = await dialog.showOpenDialog({ properties: ['openFile'] });
    if (picked.canceled || picked.filePaths.length === 0) {
      return { canceled: true as const, filePath: null };
    }
    return { canceled: false as const, filePath: picked.filePaths[0] };
  });

  handle(IPC_CHANNELS.RAW_SHELL_PICK_DOWNLOAD_DEST, async (_e, rawArg) => {
    const defaultName = typeof rawArg === 'string' && rawArg.trim() ? rawArg.trim() : 'downloaded-file';
    const picked = await dialog.showSaveDialog({ defaultPath: defaultName });
    if (picked.canceled || !picked.filePath) {
      return { canceled: true as const, filePath: null };
    }
    return { canceled: false as const, filePath: picked.filePath };
  });

  // --- Ephemeral Session PATH Scripts ---
  handle(IPC_CHANNELS.PATH_SCRIPTS_GET_CONFIG, () => pathScripts.getConfig());

  handle(IPC_CHANNELS.PATH_SCRIPTS_UPDATE_CONFIG, (_e, rawArg) => {
    const req = PathScriptsUpdateConfigSchema.parse(rawArg);
    return pathScripts.updateConfig(req);
  });

  handle(IPC_CHANNELS.PATH_SCRIPTS_UPSERT, (_e, rawArg) => {
    const req = PathScriptsUpsertSchema.parse(rawArg);
    return pathScripts.upsertScript(req);
  });

  handle(IPC_CHANNELS.PATH_SCRIPTS_DELETE, (_e, rawArg) => {
    const req = PathScriptsDeleteSchema.parse(rawArg);
    return pathScripts.deleteScript(req.scriptId);
  });
}

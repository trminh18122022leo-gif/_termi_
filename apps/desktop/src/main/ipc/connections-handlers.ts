import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { dialog, ipcMain, type IpcMainInvokeEvent, type WebContents } from 'electron';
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
  IPC_CHANNELS,
  LogAddBookmarkSchema,
  LogClearSchema,
  LogReadSchema,
  LogRemoveBookmarkSchema,
  LogSearchSchema,
  LogSetSessionLoggingSchema,
  LogUpdateConfigSchema,
  PfDeleteRuleSchema,
  PfStartRuleSchema,
  PfStopRuleSchema,
  PfUpsertRuleSchema,
} from '@termi/shared';
import {
  createFido2KeygenApproval,
  executeApprovedFido2Keygen,
  inspectSshCertificate,
  probeWindowsFido2Support,
  type TermiEcosystemServices,
} from '@termi/ecosystem';

const PickFileFormatSchema = z.object({
  format: z.enum(['ssh-config', 'known-hosts', 'putty-reg', 'mobaxterm', 'csv']),
});

export function registerConnectionsIpcHandlers(deps: {
  isManagedWebContents: (wc: WebContents) => boolean;
  ecosystem: TermiEcosystemServices;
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
    if (deps.devServerUrl) {
      if (!frameUrl.startsWith(deps.devServerUrl)) {
        throw new Error(`Unauthorized IPC origin: ${frameUrl}`);
      }
    } else if (!frameUrl.startsWith(expectedFileOriginPrefix)) {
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
  const logs = deps.ecosystem.sessionLogs;
  const policy = deps.ecosystem.policy;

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
}

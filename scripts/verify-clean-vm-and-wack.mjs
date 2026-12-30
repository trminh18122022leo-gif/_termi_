import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DEFAULT_EXPECTED_APP_NAME = 'Katarinabluu.Termi';
export const DEFAULT_EXPECTED_PUBLISHER = 'CN=E1D47F77-4A83-491A-988E-77E0D945C830';

/**
 * Parses sha256sum-formatted files (`<64-hex>  <filename>`), normalizing CRLF.
 */
export function parseSha256Sums(content) {
  const entries = new Map();
  const normalized = String(content ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  for (const rawLine of normalized.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^([a-fA-F0-9]{64})\s+\*?(.+)$/.exec(line);
    if (!match) continue;
    entries.set(match[2].trim(), match[1].toLowerCase());
  }
  return entries;
}

function getXmlAttr(attrBlock, attrName) {
  const re = new RegExp(`\\b${attrName}\\s*=\\s*"([^"]*)"`, 'i');
  const m = re.exec(attrBlock);
  return m ? m[1] : null;
}

/**
 * Zero-dependency parser for Windows App Certification Kit (WACK) XML reports.
 */
export function parseWackXml(xmlContent) {
  const normalized = String(xmlContent ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const reportMatch = /<REPORT\b([^>]*)>/i.exec(normalized);
  if (!reportMatch) {
    return null;
  }
  const attrs = reportMatch[1];
  const report = {
    overallResult: getXmlAttr(attrs, 'OVERALL_RESULT') ?? '',
    partialRun: getXmlAttr(attrs, 'PARTIAL_RUN') ?? '',
    appName: getXmlAttr(attrs, 'APP_NAME') ?? '',
    appVersion: getXmlAttr(attrs, 'APP_VERSION') ?? '',
    publisherDisplayName: getXmlAttr(attrs, 'PUBLISHER_DISPLAY_NAME') ?? '',
    appType: getXmlAttr(attrs, 'APP_TYPE') ?? '',
    kitVersion: getXmlAttr(attrs, 'VERSION') ?? '',
    id: getXmlAttr(attrs, 'ID') ?? '',
    reportGenerationTime: getXmlAttr(attrs, 'ReportGenerationTime') ?? '',
  };

  const tests = [];
  const testRe = /<TEST\b([^>]*)>([\s\S]*?)<\/TEST>/gi;
  let m;
  while ((m = testRe.exec(normalized)) !== null) {
    const testAttrs = m[1];
    const body = m[2];
    const resultMatch = /<RESULT>\s*(?:<!\[CDATA\[([\s\S]*?)\]\]>|([^<]*))\s*<\/RESULT>/i.exec(body);
    const rawResult = resultMatch ? (resultMatch[1] ?? resultMatch[2] ?? '') : '';
    const optionalRaw = (getXmlAttr(testAttrs, 'OPTIONAL') ?? '').toUpperCase();
    tests.push({
      index: getXmlAttr(testAttrs, 'INDEX') ?? '',
      name: getXmlAttr(testAttrs, 'NAME') ?? '',
      optional: optionalRaw === 'TRUE',
      result: rawResult.trim().toUpperCase(),
    });
  }

  return { report, tests };
}

function sha256File(filePath) {
  const hash = crypto.createHash('sha256');
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(1024 * 1024);
    let read;
    while ((read = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, read));
    }
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest('hex');
}

/**
 * Fail-closed verifier for Clean-VM Windows Sandbox JSON report and WACK XML report
 * cross-checked against release/SHA256SUMS.txt (and optional on-disk .appx package).
 */
export function verifyCleanVmAndWack({
  cleanVmPath,
  wackPath,
  checksumsPath,
  appxPath = null,
  expectedAppName = DEFAULT_EXPECTED_APP_NAME,
  expectedPublisher = DEFAULT_EXPECTED_PUBLISHER,
}) {
  const errors = [];
  const warnings = [];

  let checksums = new Map();
  let rcEntry = null;
  let appxEntry = null;
  if (!checksumsPath || !fs.existsSync(checksumsPath)) {
    errors.push(`[checksums-missing] SHA256SUMS file not found: ${checksumsPath}`);
  } else {
    checksums = parseSha256Sums(fs.readFileSync(checksumsPath, 'utf8'));
    if (checksums.size === 0) {
      errors.push(`[checksums-empty] No valid SHA-256 entries found in ${checksumsPath}`);
    } else {
      for (const [name, hash] of checksums.entries()) {
        if (!rcEntry && /-setup.*\.exe$/i.test(name)) {
          rcEntry = { name, sha256: hash };
        }
        if (!appxEntry && /\.(appx|msix)$/i.test(name)) {
          appxEntry = { name, sha256: hash };
        }
      }
      if (!rcEntry) {
        errors.push(`[checksums-missing-rc] No RC setup .exe entry found in ${checksumsPath}`);
      }
      if (!appxEntry) {
        errors.push(`[checksums-missing-appx] No .appx/.msix entry found in ${checksumsPath}`);
      }
    }
  }

  let cleanVmSummary = null;
  if (!cleanVmPath || !fs.existsSync(cleanVmPath)) {
    errors.push(`[clean-vm-missing] Clean-VM QA report not found: ${cleanVmPath}`);
  } else {
    let data = null;
    try {
      data = JSON.parse(fs.readFileSync(cleanVmPath, 'utf8').replace(/^\uFEFF/, ''));
    } catch (err) {
      errors.push(`[clean-vm-invalid-json] Failed to parse ${cleanVmPath}: ${err.message}`);
    }
    if (data && typeof data === 'object') {
      const mode = String(data.mode ?? '');
      const overallStatus = String(data.overallStatus ?? '');
      const sha256 = String(data.sha256 ?? '').toLowerCase();
      const installer = String(data.installer ?? '');
      const steps = Array.isArray(data.steps) ? data.steps : [];
      const failedSteps = steps.filter((s) => String(s?.status ?? '') !== 'PASS');

      if (data.dryRun === true || /dry[-_]?run/i.test(mode)) {
        errors.push(`[clean-vm-dry-run] DryRun report is rejected (mode="${mode}", dryRun=${String(data.dryRun)})`);
      }
      if (mode !== 'clean-vm-full') {
        errors.push(`[clean-vm-mode] Expected mode="clean-vm-full", got "${mode}"`);
      }
      if (overallStatus !== 'PASS') {
        errors.push(`[clean-vm-status] Expected overallStatus="PASS", got "${overallStatus}"`);
      }
      if (data.fatalError !== null && data.fatalError !== undefined) {
        errors.push(`[clean-vm-fatal] Expected fatalError=null, got ${JSON.stringify(data.fatalError)}`);
      }
      if (steps.length === 0) {
        errors.push('[clean-vm-no-steps] Clean-VM report contains 0 steps');
      } else if (failedSteps.length > 0) {
        errors.push(
          `[clean-vm-step-fail] Non-PASS step(s): ${failedSteps.map((s) => `${s.step}=${s.status}`).join(', ')}`
        );
      }
      if (rcEntry) {
        if (!sha256 || sha256 !== rcEntry.sha256) {
          errors.push(
            `[clean-vm-sha256-mismatch] Clean-VM sha256 "${sha256 || 'missing'}" != SHA256SUMS "${rcEntry.sha256}" (${rcEntry.name})`
          );
        }
        if (installer && installer !== rcEntry.name) {
          errors.push(
            `[clean-vm-installer-mismatch] Clean-VM installer "${installer}" != SHA256SUMS "${rcEntry.name}"`
          );
        }
      }

      cleanVmSummary = {
        path: cleanVmPath,
        mode,
        overallStatus,
        timestamp: data.timestamp ?? null,
        installer,
        sha256,
        stepsPassed: steps.length - failedSteps.length,
        stepsTotal: steps.length,
      };
    }
  }

  let wackSummary = null;
  if (!wackPath || !fs.existsSync(wackPath)) {
    errors.push(`[wack-missing] WACK XML report not found: ${wackPath}`);
  } else {
    const parsed = parseWackXml(fs.readFileSync(wackPath, 'utf8'));
    if (!parsed) {
      errors.push(`[wack-invalid-xml] Missing <REPORT> root element in ${wackPath}`);
    } else {
      const { report, tests } = parsed;
      const mandatory = tests.filter((t) => !t.optional);
      const optional = tests.filter((t) => t.optional);
      const mandatoryNonPass = mandatory.filter((t) => t.result !== 'PASS');
      const optionalNonPass = optional.filter((t) => t.result !== 'PASS');

      if (report.partialRun.toUpperCase() !== 'FALSE') {
        errors.push(`[wack-partial-run] Expected PARTIAL_RUN="FALSE", got "${report.partialRun}"`);
      }
      if (report.overallResult.toUpperCase() !== 'PASS') {
        errors.push(`[wack-overall-result] Expected OVERALL_RESULT="PASS", got "${report.overallResult}"`);
      }
      if (expectedAppName && report.appName !== expectedAppName) {
        errors.push(`[wack-app-name-mismatch] Expected APP_NAME="${expectedAppName}", got "${report.appName}"`);
      }
      if (expectedPublisher && report.publisherDisplayName && report.publisherDisplayName !== expectedPublisher) {
        errors.push(
          `[wack-publisher-mismatch] Expected PUBLISHER_DISPLAY_NAME="${expectedPublisher}", got "${report.publisherDisplayName}"`
        );
      }
      if (tests.length === 0) {
        errors.push('[wack-no-tests] WACK XML report contains 0 <TEST> entries');
      } else if (mandatory.length === 0) {
        errors.push('[wack-no-mandatory-tests] WACK XML report contains 0 mandatory (OPTIONAL="FALSE") tests');
      }
      if (mandatoryNonPass.length > 0) {
        errors.push(
          `[wack-mandatory-fail] Mandatory WACK test(s) failed: ${mandatoryNonPass
            .map((t) => `INDEX=${t.index} "${t.name}" (${t.result})`)
            .join('; ')}`
        );
      }
      for (const opt of optionalNonPass) {
        warnings.push(
          `Optional WACK test INDEX=${opt.index} "${opt.name}" returned ${opt.result} (OPTIONAL="TRUE", non-blocking; e.g., Windows S Mode check).`
        );
      }

      let appxVerifiedSha256 = null;
      const candidateAppx =
        appxPath ||
        (appxEntry && checksumsPath ? path.join(path.dirname(checksumsPath), appxEntry.name) : null);
      if (candidateAppx && fs.existsSync(candidateAppx) && appxEntry) {
        appxVerifiedSha256 = sha256File(candidateAppx);
        if (appxVerifiedSha256 !== appxEntry.sha256) {
          errors.push(
            `[appx-sha256-mismatch] On-disk ${candidateAppx} sha256 "${appxVerifiedSha256}" != SHA256SUMS "${appxEntry.sha256}"`
          );
        }
      } else if (appxPath && !fs.existsSync(appxPath)) {
        errors.push(`[appx-missing] Specified .appx file not found: ${appxPath}`);
      }

      wackSummary = {
        path: wackPath,
        id: report.id,
        appName: report.appName,
        appVersion: report.appVersion,
        publisherDisplayName: report.publisherDisplayName,
        kitVersion: report.kitVersion,
        reportGenerationTime: report.reportGenerationTime,
        overallResult: report.overallResult,
        partialRun: report.partialRun,
        totalTests: tests.length,
        mandatoryPass: mandatory.length - mandatoryNonPass.length,
        mandatoryTotal: mandatory.length,
        optionalPass: optional.length - optionalNonPass.length,
        optionalTotal: optional.length,
        optionalNonPass: optionalNonPass.map((t) => ({ index: t.index, name: t.name, result: t.result })),
        appxVerifiedSha256,
      };
    }
  }

  const ok = errors.length === 0;
  return {
    ok,
    status: ok ? (warnings.length > 0 ? 'PASS_WITH_OPTIONAL_WARNINGS' : 'PASS') : 'FAIL',
    cleanVm: cleanVmSummary,
    wack: wackSummary,
    checksums: {
      path: checksumsPath,
      rc: rcEntry,
      appx: appxEntry,
    },
    warnings,
    errors,
  };
}

function getArg(name, fallback) {
  const idx = process.argv.indexOf(name);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const isCli =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isCli) {
  const rootDir = process.cwd();
  const cleanVmPath = path.resolve(rootDir, getArg('--clean-vm', 'reports/clean-vm-qa-result.json'));
  const wackPath = path.resolve(rootDir, getArg('--wack', 'reports/wack-result-v100.xml'));
  const checksumsPath = path.resolve(rootDir, getArg('--checksums', 'release/SHA256SUMS.txt'));
  const appxArg = getArg('--appx', '');
  const appxPath = appxArg ? path.resolve(rootDir, appxArg) : null;
  const expectedAppName = getArg('--expected-app-name', DEFAULT_EXPECTED_APP_NAME);
  const expectedPublisher = getArg('--expected-publisher', DEFAULT_EXPECTED_PUBLISHER);

  const result = verifyCleanVmAndWack({
    cleanVmPath,
    wackPath,
    checksumsPath,
    appxPath,
    expectedAppName,
    expectedPublisher,
  });

  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) {
    process.exitCode = 1;
  }
}

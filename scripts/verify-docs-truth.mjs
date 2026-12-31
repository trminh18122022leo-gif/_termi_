import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DATE_RE = /\b20\d{2}-\d{2}-\d{2}\b/;
const TEST_PATH_RE = /\btests\/[A-Za-z0-9._/-]+\.(?:test|spec)\.(?:ts|tsx|js|mjs|cjs)\b/g;

function normalizeText(raw) {
  return String(raw ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

function getActiveChangelogSection(content) {
  const normalized = normalizeText(content);
  const idx = normalized.search(/^##\s+v0\.2\.0\b/m);
  return idx >= 0 ? normalized.slice(0, idx) : normalized;
}

function extractFirstMatch(text, regex) {
  const m = regex.exec(text);
  return m ? m[1] : null;
}

function detectP7Layer2Status(text) {
  const lines = normalizeText(text).split('\n');
  for (const line of lines) {
    if (!/(Lớp 2|P7 Lớp 2|ký số production|Ký số\s+`?\.exe`?\s+GitHub|Ký số production)/i.test(line)) {
      continue;
    }
    if (/DEFERRED|BLOCKED/i.test(line)) return 'DEFERRED_OR_BLOCKED';
    if (/\bVERIFIED\b/i.test(line) && !/TEST-CERT VERIFIED/i.test(line)) return 'VERIFIED';
  }
  return null;
}

function detectManualQaStatus(text) {
  const lines = normalizeText(text).split('\n');
  for (const line of lines) {
    if (!/(MANUAL_QA_CHECKLIST|5 (?:hạng )?mục thủ công|UAC\s*\/\s*GPG\s*Pinentry|UAC thật\s*\/\s*GPG)/i.test(line)) {
      continue;
    }
    if (/UNVERIFIED|PENDING/i.test(line)) return 'UNVERIFIED_OR_PENDING';
    if (/\bVERIFIED\b/i.test(line) && !/chưa|không/i.test(line)) return 'VERIFIED';
  }
  return null;
}

function extractArtifactHashes(text) {
  const hashes = new Map();
  const normalized = normalizeText(text);
  const patterns = [
    {
      re: /(Termi\.exe)[^\n]{0,80}?([a-f0-9]{64})/i,
    },
    {
      re: /(Termi-\d+\.\d+\.\d+-win-x64-setup-unsigned-rc\.exe)[^\n]{0,80}?([a-f0-9]{64})/i,
    },
    {
      re: /(Termi-\d+\.\d+\.\d+-win-x64-portable-unsigned-rc\.exe)[^\n]{0,80}?([a-f0-9]{64})/i,
    },
    {
      re: /(Termi-\d+\.\d+\.\d+-win-x64-store\.appx)[^\n]{0,80}?([a-f0-9]{64})/i,
    },
  ];
  for (const { re } of patterns) {
    const m = re.exec(normalized);
    if (m) {
      hashes.set(m[1], m[2].toLowerCase());
    }
  }
  return hashes;
}

/**
 * Extracts core cross-checked release metrics from a project document.
 */
export function extractCoreMetrics(docName, rawContent) {
  const full = normalizeText(rawContent);
  const active = docName === 'CHANGELOG.md' ? getActiveChangelogSection(full) : full;

  const electronVersion =
    extractFirstMatch(active, /Electron[\s*`"'@]*(?:v)?(\d+\.\d+\.\d+)/i) ??
    extractFirstMatch(active, /electron@(\d+\.\d+\.\d+)/i);
  const conptyVersion = extractFirstMatch(active, /ConPTY[\s*`"']*(\d+\.\d+\.\d+)/i);
  const sbomCount =
    extractFirstMatch(active, /SBOM(?:\s+(?:&|và)\s+Giấy phép)?[^\d\n]{0,60}?(\d{3,4})\b/i) ??
    extractFirstMatch(active, /\b(\d{3,4})\b[^\n]{0,30}SBOM/i);

  return {
    docName,
    electronVersion,
    conptyVersion,
    sbomCount,
    p7Layer2Status: detectP7Layer2Status(active),
    manualQaStatus: detectManualQaStatus(active),
    artifactHashes: extractArtifactHashes(active),
  };
}

/**
 * Audits every feature row or bullet carrying a standalone FULL label in FEATURE_MATRIX.md.
 * Fails closed if a FULL line lacks an existing repo test file path or YYYY-MM-DD verification date.
 */
export function auditFeatureMatrixFullLabels(rawContent, rootDir) {
  const normalized = normalizeText(rawContent);
  const lines = normalized.split('\n');
  const errors = [];
  const checkedFullLines = [];
  let seenSection = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    const lineNo = i + 1;

    if (/^##\s+/.test(trimmed)) {
      seenSection = true;
      continue;
    }
    if (!seenSection) continue; // Skip top title / status legend glossary
    if (!trimmed || /^\|[\s:-]+\|$/.test(trimmed)) continue;
    if (/^\*\(.*\)\*$/.test(trimmed)) continue; // Skip italic historical notes

    const isTableFullCell = /\|\s*(?:\*\*|`|\*\*`)*FULL(?:`|\*\*|`\*\*)*\s*\|/.test(line);
    const isBulletFullBadge = /^[-*]\s+.*(?:\*\*FULL\*\*|`FULL`)/.test(trimmed);

    // Block known partial/experimental features from ever being labeled FULL or VERIFIED
    if (/(Kitty Graphics|parseKittyGraphicsApc|ITerminalHandoff|ghostty-web@0\.4\.0)/i.test(line)) {
      if (isTableFullCell || isBulletFullBadge || /\|\s*(?:\*\*|`|\*\*`)*VERIFIED(?:`|\*\*|`\*\*)*\s*\|/.test(line)) {
        errors.push(
          `[docs-overclaimed-feature] FEATURE_MATRIX.md:${lineNo} labels a partial/experimental item as FULL/VERIFIED: ${trimmed.slice(0, 140)}`
        );
      }
    }

    if (!isTableFullCell && !isBulletFullBadge) continue;

    const testRefs = [...new Set(line.match(TEST_PATH_RE) ?? [])];
    const existingRefs = testRefs.filter((rel) => fs.existsSync(path.resolve(rootDir, rel)));
    const hasDate = DATE_RE.test(line);

    checkedFullLines.push({
      line: lineNo,
      testRefs,
      existingRefs,
      hasDate,
    });

    if (testRefs.length === 0) {
      errors.push(
        `[full-missing-test-ref] FEATURE_MATRIX.md:${lineNo} has label FULL without any test file reference (tests/.../*.test.ts|*.spec.ts).`
      );
    } else if (existingRefs.length === 0) {
      errors.push(
        `[full-broken-test-ref] FEATURE_MATRIX.md:${lineNo} has label FULL referencing non-existent test file(s): ${testRefs.join(', ')}`
      );
    }

    if (!hasDate) {
      errors.push(
        `[full-missing-date] FEATURE_MATRIX.md:${lineNo} has label FULL without a YYYY-MM-DD verification date.`
      );
    }
  }

  return { checkedFullLines, errors };
}

function checkConsistentField(label, docsMetrics, field, errors) {
  const present = [];
  for (const m of docsMetrics) {
    if (!m[field]) {
      errors.push(`[doc-missing-${field}] ${m.docName} is missing ${label}.`);
    } else {
      present.push({ doc: m.docName, value: m[field] });
    }
  }
  const unique = [...new Set(present.map((p) => p.value))];
  if (unique.length > 1) {
    errors.push(
      `[doc-mismatch-${field}] ${label} differs across docs: ${present.map((p) => `${p.doc}=${p.value}`).join(', ')}`
    );
  }
  return unique.length === 1 ? unique[0] : null;
}

/**
 * Verifies truthfulness and cross-document consistency across FEATURE_MATRIX.md,
 * CHANGELOG.md, HANDOFF.md, and SECURITY.md (fail-closed).
 */
export function verifyDocsTruth({
  rootDir = process.cwd(),
  featureMatrixPath,
  changelogPath,
  handoffPath,
  securityPath,
}) {
  const errors = [];
  const docDefs = [
    { docName: 'FEATURE_MATRIX.md', filePath: featureMatrixPath },
    { docName: 'CHANGELOG.md', filePath: changelogPath },
    { docName: 'HANDOFF.md', filePath: handoffPath },
    { docName: 'SECURITY.md', filePath: securityPath },
  ];

  const loaded = [];
  for (const d of docDefs) {
    if (!d.filePath || !fs.existsSync(d.filePath)) {
      errors.push(`[doc-missing] Required document not found: ${d.filePath}`);
      continue;
    }
    const content = fs.readFileSync(d.filePath, 'utf8');
    if (!content.trim()) {
      errors.push(`[doc-empty] Required document is empty: ${d.filePath}`);
      continue;
    }
    loaded.push({ ...d, content });
  }

  if (loaded.length < 4) {
    return {
      ok: false,
      status: 'FAIL',
      fullAudit: { checkedFullLines: [] },
      metrics: {},
      errors,
    };
  }

  const fm = loaded.find((d) => d.docName === 'FEATURE_MATRIX.md');
  const fullAudit = auditFeatureMatrixFullLabels(fm.content, rootDir);
  errors.push(...fullAudit.errors);

  const docsMetrics = loaded.map((d) => extractCoreMetrics(d.docName, d.content));
  const electronVersion = checkConsistentField('Electron version', docsMetrics, 'electronVersion', errors);
  const conptyVersion = checkConsistentField('ConPTY version', docsMetrics, 'conptyVersion', errors);
  const sbomCount = checkConsistentField('SBOM component count', docsMetrics, 'sbomCount', errors);

  // Status consistency check across FEATURE_MATRIX.md, SECURITY.md, HANDOFF.md (and CHANGELOG.md if present)
  const p7Statuses = docsMetrics.filter((m) => m.p7Layer2Status !== null);
  const p7Unique = [...new Set(p7Statuses.map((m) => m.p7Layer2Status))];
  if (p7Unique.length > 1) {
    errors.push(
      `[doc-status-conflict-p7] P7 Layer 2 (.exe prod signing) status conflicts across docs: ${p7Statuses
        .map((m) => `${m.docName}=${m.p7Layer2Status}`)
        .join(', ')}`
    );
  }
  const manualStatuses = docsMetrics.filter((m) => m.manualQaStatus !== null);
  const manualUnique = [...new Set(manualStatuses.map((m) => m.manualQaStatus))];
  if (manualUnique.length > 1) {
    errors.push(
      `[doc-status-conflict-manual-qa] 5 manual QA items status conflicts across docs: ${manualStatuses
        .map((m) => `${m.docName}=${m.manualQaStatus}`)
        .join(', ')}`
    );
  }

  // Artifact SHA-256 cross-check between FEATURE_MATRIX.md and HANDOFF.md
  const fmMetrics = docsMetrics.find((m) => m.docName === 'FEATURE_MATRIX.md');
  const hoMetrics = docsMetrics.find((m) => m.docName === 'HANDOFF.md');
  const hashComparisons = [];
  if (fmMetrics && hoMetrics) {
    for (const [artifact, fmHash] of fmMetrics.artifactHashes.entries()) {
      const hoHash = hoMetrics.artifactHashes.get(artifact);
      if (hoHash) {
        hashComparisons.push({ artifact, featureMatrix: fmHash, handoff: hoHash, match: fmHash === hoHash });
        if (fmHash !== hoHash) {
          errors.push(
            `[doc-hash-mismatch] SHA-256 for ${artifact} differs: FEATURE_MATRIX.md=${fmHash}, HANDOFF.md=${hoHash}`
          );
        }
      }
    }
  }

  const ok = errors.length === 0;
  return {
    ok,
    status: ok ? 'PASS' : 'FAIL',
    fullAudit: {
      checkedFullCount: fullAudit.checkedFullLines.length,
      checkedFullLines: fullAudit.checkedFullLines,
    },
    metrics: {
      electronVersion,
      conptyVersion,
      sbomCount,
      p7Layer2Status: p7Unique.length === 1 ? p7Unique[0] : p7Unique,
      manualQaStatus: manualUnique.length === 1 ? manualUnique[0] : manualUnique,
      perDoc: docsMetrics.map((m) => ({
        docName: m.docName,
        electronVersion: m.electronVersion,
        conptyVersion: m.conptyVersion,
        sbomCount: m.sbomCount,
        p7Layer2Status: m.p7Layer2Status,
        manualQaStatus: m.manualQaStatus,
        artifactHashCount: m.artifactHashes.size,
      })),
    },
    hashComparisons,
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
  const rootDir = path.resolve(getArg('--root', process.cwd()));
  const result = verifyDocsTruth({
    rootDir,
    featureMatrixPath: path.resolve(rootDir, getArg('--feature-matrix', 'FEATURE_MATRIX.md')),
    changelogPath: path.resolve(rootDir, getArg('--changelog', 'CHANGELOG.md')),
    handoffPath: path.resolve(rootDir, getArg('--handoff', 'HANDOFF.md')),
    securityPath: path.resolve(rootDir, getArg('--security', 'SECURITY.md')),
  });

  console.log(JSON.stringify(result, null, 2));
  if (!result.ok) {
    process.exitCode = 1;
  }
}

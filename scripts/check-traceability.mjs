import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const traceDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'superpowers', 'traceability');
const ID_PATTERN = /^(P[0-2]-\d{2}|[A-Z]+-\d{3,4}|G[0-3]-\d{2}|R-\d{3})$/;
const STAGES = new Set(['Stage 0', 'Stage 1', 'Stage 2', 'Stage 3']);

function stageTokens(value) {
  return value.split('/').map(s => s.trim()).filter(Boolean);
}

function parseCsv(file) {
  const text = readFileSync(join(traceDir, file), 'utf8');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else field += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ',') { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      if (row.some(f => f !== '')) rows.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  if (inQuotes) throw new Error(`${file}: unterminated quoted field`);
  return rows;
}

function splitIds(value) {
  return value.split(';').map(s => s.trim()).filter(Boolean);
}

const findings = [];
const files = ['audit-findings-map.csv', 'requirements.csv', 'verification-matrix.csv', 'release-gates.csv', 'risks.csv'];
const knownIds = {
  findings: new Set(),
  requirements: new Set(),
  verification: new Set(),
  gates: new Set(),
  risks: new Set(),
};

for (const file of files) {
  const rows = parseCsv(file);
  const header = rows[0];
  const idCol = header.findIndex(h => /^(Audit ID|Requirement ID|Test ID|Gate ID|Risk ID)$/.test(h));
  if (idCol < 0) throw new Error(`${file}: missing primary ID column`);
  const width = header.length;
  const seen = new Set();
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (row.length !== width) {
      findings.push(`${file}:${r + 1}: malformed row length ${row.length} != ${width}`);
      continue;
    }
    const id = row[idCol].trim();
    if (!ID_PATTERN.test(id)) {
      findings.push(`${file}:${r + 1}:${idCol + 1}: invalid ID '${id}'`);
      continue;
    }
    if (seen.has(id)) findings.push(`${file}:${r + 1}:${idCol + 1}: duplicate ID '${id}'`);
    seen.add(id);
    if (file === 'audit-findings-map.csv') knownIds.findings.add(id);
    else if (file === 'requirements.csv') knownIds.requirements.add(id);
    else if (file === 'verification-matrix.csv') knownIds.verification.add(id);
    else if (file === 'release-gates.csv') knownIds.gates.add(id);
    else knownIds.risks.add(id);
    const stageIdx = header.findIndex(h => h === 'Stage' || h === 'Primary stage' || h === 'Target stage');
    const stage = stageIdx >= 0 ? row[stageIdx].trim() : null;
    if (stage) {
      for (const token of stageTokens(stage)) {
        if (token !== 'All' && !STAGES.has(token) && !/^[0-3]$/.test(token)) {
          findings.push(`${file}:${r + 1}:${stageIdx + 1}: invalid Stage '${token}'`);
        }
      }
    }
  }
}

function colIndex(header, name) { return header.findIndex(h => h === name); }

const auditRows = parseCsv('audit-findings-map.csv');
const auditHeader = auditRows[0];
const reqIdx = colIndex(auditHeader, 'Requirement IDs');
for (let r = 1; r < auditRows.length; r++) {
  const row = auditRows[r];
  if (row.length !== auditHeader.length) continue;
  if (splitIds(row[reqIdx]).length === 0) {
    findings.push(`audit-findings-map.csv:${r + 1}:${reqIdx + 1}: finding '${row[0]}' has no requirements`);
  }
}

const reqRows = parseCsv('requirements.csv');
const reqHeader = reqRows[0];
const reqAuditIdx = colIndex(reqHeader, 'Audit finding(s)');
const reqCoverage = new Map();
for (let r = 1; r < reqRows.length; r++) {
  const row = reqRows[r];
  if (row.length !== reqHeader.length) continue;
  const id = row[0].trim();
  reqCoverage.set(id, {
    hasVerification: false,
    hasGate: false,
  });
  for (const aid of splitIds(row[reqAuditIdx])) {
    if (aid !== 'ALL' && !knownIds.findings.has(aid)) {
      findings.push(`requirements.csv:${r + 1}:${reqAuditIdx + 1}: unknown audit finding '${aid}'`);
    }
  }
}

const verRows = parseCsv('verification-matrix.csv');
const verHeader = verRows[0];
const verReqIdx = colIndex(verHeader, 'Requirement IDs');
const verStageIdx = colIndex(verHeader, 'Stage');
for (let r = 1; r < verRows.length; r++) {
  const row = verRows[r];
  if (row.length !== verHeader.length) continue;
  for (const rid of splitIds(row[verReqIdx])) {
    if (!knownIds.requirements.has(rid)) {
      findings.push(`verification-matrix.csv:${r + 1}:${verReqIdx + 1}: unknown requirement '${rid}'`);
    } else if (reqCoverage.has(rid)) {
      reqCoverage.get(rid).hasVerification = true;
    }
  }
  const stage = row[verStageIdx].trim();
  if (!STAGES.has(stage)) findings.push(`verification-matrix.csv:${r + 1}:${verStageIdx + 1}: invalid Stage '${stage}'`);
}

const gateRows = parseCsv('release-gates.csv');
const gateHeader = gateRows[0];
const gateReqIdx = colIndex(gateHeader, 'Requirement IDs');
const gateEvIdx = colIndex(gateHeader, 'Evidence/Test');
for (let r = 1; r < gateRows.length; r++) {
  const row = gateRows[r];
  if (row.length !== gateHeader.length) continue;
  for (const rid of splitIds(row[gateReqIdx])) {
    if (!knownIds.requirements.has(rid)) {
      findings.push(`release-gates.csv:${r + 1}:${gateReqIdx + 1}: unknown requirement '${rid}'`);
    } else if (reqCoverage.has(rid)) {
      reqCoverage.get(rid).hasGate = true;
    }
  }
  for (const ev of splitIds(row[gateEvIdx])) {
    if (ID_PATTERN.test(ev) && !knownIds.verification.has(ev) && !knownIds.gates.has(ev)) {
      findings.push(`release-gates.csv:${r + 1}:${gateEvIdx + 1}: unknown evidence ID '${ev}'`);
    }
  }
}

const riskRows = parseCsv('risks.csv');
const riskHeader = riskRows[0];
const riskReqIdx = colIndex(riskHeader, 'Requirement controls');
for (let r = 1; r < riskRows.length; r++) {
  const row = riskRows[r];
  if (row.length !== riskHeader.length) continue;
  for (const rid of splitIds(row[riskReqIdx])) {
    if (!knownIds.requirements.has(rid)) {
      findings.push(`risks.csv:${r + 1}:${riskReqIdx + 1}: unknown requirement '${rid}'`);
    }
  }
}

for (const [rid, cov] of reqCoverage) {
  if (!cov.hasVerification && !cov.hasGate) {
    findings.push(`requirements.csv: requirement '${rid}' has no verification item or release gate`);
  }
}

if (findings.length) {
  console.error(findings.join('\n'));
  process.exit(1);
}
console.log(`Traceability OK: ${knownIds.findings.size} findings, ${knownIds.requirements.size} requirements, ${knownIds.verification.size} verification items, ${knownIds.risks.size} risks, ${knownIds.gates.size} gates`);

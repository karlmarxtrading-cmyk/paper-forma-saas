import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// The rehearsal build must finish before its provider log is available. Production
// reads that completed preview; rehearsal itself never requires its own future log.
export function verifyRehearsal(root, qualification, branch) {
  const dir = join(root, 'evidence/local15/rehearsal');
  const metadata = JSON.parse(readFileSync(join(dir, 'pages-deployment.json'), 'utf8'));
  const log = readFileSync(join(dir, 'pages-build.log'), 'utf8');
  const line = log.split(/\r?\n/).find(row => row.includes('PAPERFORMA_PAGES_BUILD '));
  if (!line) throw Error('Log rehearsal Pages tidak memuat hasil build.');
  const record = JSON.parse(line.slice(line.indexOf('PAPERFORMA_PAGES_BUILD ')+'PAPERFORMA_PAGES_BUILD '.length));
  const sha = createHash('sha256').update(log).digest('hex');
  const url = new URL(metadata.url);
  if (!branch || !qualification.eligibleForRehearsal || !metadata.deploymentId ||
      metadata.environment !== 'preview' || metadata.buildStatus !== 'success' || metadata.logSha256 !== sha ||
      url.protocol !== 'https:' || url.username || url.password || url.origin !== record.url ||
      !/^[0-9a-f]{40}$/.test(metadata.commit) || metadata.commit !== record.commit ||
      metadata.branch !== branch || record.branch !== branch || record.mode !== 'preview-rehearsal' ||
      record.runId !== qualification.runId || record.localProfile !== 'PF-LOCAL-1.0' ||
      record.candidateSha256 !== qualification.identity.candidateSha256 ||
      record.distTreeSha256 !== qualification.identity.distTreeSha256 || record.passed !== 24) {
    throw Error('Bukti rehearsal Pages tidak cocok dengan kandidat, branch atau putaran.');
  }
  return {status:'PASS',deploymentId:metadata.deploymentId,url:url.origin,commit:record.commit};
}

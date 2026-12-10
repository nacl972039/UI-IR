import path from 'node:path'
import { mkdir, writeFile } from 'node:fs/promises'

function clone(value) {
  if (value == null || typeof value !== 'object') return value
  if (typeof structuredClone === 'function') return structuredClone(value)
  return JSON.parse(JSON.stringify(value))
}

function sanitizeSegment(value) {
  return String(value || 'unknown')
    .trim()
    .replace(/[<>:"/\\|?*\x00-\x1F]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    || 'unknown'
}

function sanitizeFileName(filename) {
  const raw = String(filename || 'artifact')
  const lastDot = raw.lastIndexOf('.')
  if (lastDot <= 0) return sanitizeSegment(raw)
  const stem = sanitizeSegment(raw.slice(0, lastDot))
  const ext = sanitizeSegment(raw.slice(lastDot + 1))
  return stem + '.' + ext
}

function defaultArchiveDir(rootDir, pack) {
  const caseId = sanitizeSegment(pack?.caseId || 'case')
  const platform = sanitizeSegment(pack?.platform || 'compose')
  return path.resolve(rootDir || path.resolve(process.cwd(), 'outputs', 'research'), caseId + '.' + platform)
}

function buildManifest(pack, files) {
  return {
    version: pack?.version || '0.1',
    caseId: pack?.caseId || 'case',
    platform: pack?.platform || 'compose',
    generatedAt: pack?.researchBundle?.generatedAt || null,
    researchVersion: pack?.researchBundle?.version || null,
    reportVersion: pack?.report?.version || null,
    files,
  }
}

export async function writeResearchArchive(pack, options = {}) {
  if (!pack || !Array.isArray(pack.files)) {
    throw new Error('invalid research pack')
  }

  const directory = defaultArchiveDir(options.rootDir, pack)
  await mkdir(directory, { recursive: true })

  const archivedFiles = []
  for (const file of pack.files) {
    const safeName = sanitizeFileName(file.filename)
    const filePath = path.join(directory, safeName)
    await writeFile(filePath, String(file.text ?? ''), 'utf8')
    archivedFiles.push({
      kind: file.kind || 'unknown',
      filename: safeName,
      mime: file.mime || 'text/plain',
      path: filePath,
    })
  }

  const manifest = buildManifest(pack, archivedFiles)
  const manifestPath = path.join(directory, 'manifest.json')
  manifest.files = [...archivedFiles, { kind: 'manifest', filename: 'manifest.json', mime: 'application/json', path: manifestPath }]
  await writeFile(manifestPath, JSON.stringify(manifest, null, 2), 'utf8')

  return {
    directory,
    manifestPath,
    manifest: clone(manifest),
  }
}

export async function writeEvidenceArchive(pack, options = {}) {
  if (!pack || !pack.manifest || !pack.evidenceRun || !pack.metrics) {
    throw new Error('invalid evidence pack')
  }
  const manifest = pack.manifest
  const caseId = sanitizeSegment(manifest.caseId || 'case')
  const platform = sanitizeSegment(manifest.target || 'unknown')
  const directory = path.resolve(options.rootDir || path.resolve(process.cwd(), 'outputs', 'evidence'), caseId + '.' + platform)
  await mkdir(directory, { recursive: true })

  const files = []
  const writeJson = async (kind, filename, value) => {
    const safeName = sanitizeFileName(filename)
    const filePath = path.join(directory, safeName)
    await writeFile(filePath, JSON.stringify(value, null, 2), 'utf8')
    files.push({ kind, filename: safeName, mime: 'application/json', path: filePath })
  }

  await writeJson('benchmark-manifest', 'benchmark-manifest.json', manifest)
  await writeJson('evidence-run', 'evidence-run.json', pack.evidenceRun)
  await writeJson('metrics', 'metrics.json', pack.metrics)
  await writeJson('environment', 'environment.json', pack.environment || pack.evidenceRun.evidence?.environment || manifest.environment || {})
  for (const artifact of Array.isArray(pack.artifacts) ? pack.artifacts : []) {
    const safeName = sanitizeFileName(artifact.filename)
    const filePath = path.join(directory, safeName)
    const payload = artifact.data !== undefined ? artifact.data : String(artifact.text ?? '')
    if (artifact.encoding) await writeFile(filePath, payload, artifact.encoding)
    else await writeFile(filePath, payload)
    files.push({ kind: artifact.kind || 'artifact', filename: safeName, mime: artifact.mime || 'application/octet-stream', path: filePath })
  }

  const archiveManifest = {
    version: manifest.version || '1.0',
    kind: 'ui-ir-evidence-archive',
    caseId: manifest.caseId || 'case',
    family: manifest.family || null,
    platform: manifest.target || 'unknown',
    runtimeStatus: pack.evidenceRun.runtimeVerdict?.status || 'unavailable',
    files,
  }
  const manifestPath = path.join(directory, 'manifest.json')
  archiveManifest.files = [...files, { kind: 'manifest', filename: 'manifest.json', mime: 'application/json', path: manifestPath }]
  await writeFile(manifestPath, JSON.stringify(archiveManifest, null, 2), 'utf8')
  return { directory, manifestPath, manifest: clone(archiveManifest) }
}

import { mkdir, writeFile, readFile } from "node:fs/promises"
import { createHash } from "node:crypto"
import path from "node:path"
import { repositoryRoot, redact, redactValue } from "./config.mjs"

export function evidenceDestination(output) {
  const outputRoot = path.join(repositoryRoot, "outputs/research-ui-ir-phase2a-model")
  const destination = path.resolve(output)
  const relative = path.relative(outputRoot, destination)
  if (!relative || relative.startsWith("..") || path.isAbsolute(relative)) throw new TypeError("output outside experiment root")
  return { outputRoot, destination }
}

// Runtime evidence is new output, never a source edit or an overwrite of a completed attempt.
// Callers pass observations, not configuration objects or credential-bearing request headers.
export async function writeModelEvidence({ output, files, secret = "" }) {
  const { outputRoot, destination } = evidenceDestination(output)
  const entries = Object.entries(files)
  if (entries.some(([name]) => !/^[a-z0-9][a-z0-9.-]*\.(json|log|md)$/.test(name)
    || /config|manifest/i.test(name))) throw new TypeError("invalid evidence file name")
  const payloads = entries.map(([name, value]) => [name,
    typeof value === "string" ? redact(value, secret) : JSON.stringify(redactValue(value, secret), null, 2) + "\n"])
  await mkdir(outputRoot, { recursive: true })
  await mkdir(destination, { recursive: false })
  const digests = {}
  for (const [name, text] of payloads) {
    const file = path.join(destination, name)
    await writeFile(file, text, { encoding: "utf8", flag: "wx" })
    if (!(await readFile(file)).equals(Buffer.from(text))) throw new Error("evidence readback mismatch")
    digests[name] = createHash("sha256").update(text).digest("hex")
  }
  const manifest = JSON.stringify({ kind: "phase2a-model-output-digests", algorithm: "raw-sha256", files: digests }, null, 2) + "\n"
  await writeFile(path.join(destination, "evidence-manifest.json"), manifest, { encoding: "utf8", flag: "wx" })
  if ((await readFile(path.join(destination, "evidence-manifest.json"), "utf8")) !== manifest)
    throw new Error("evidence manifest readback mismatch")
  return { destination, files: digests }
}

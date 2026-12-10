import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { fnv1a32 } from "../../packages/ui-ir/src/protocol.js"

const root = path.resolve("docs/research/datasets/ui-ir-v1/independent")
const registryPath = path.join(root, "registry.json")

export async function generateIndependentReferences() {
  const registry = JSON.parse(await readFile(registryPath, "utf8"))
  const browser = await chromium.launch({ headless: true })
  try {
    for (const reference of registry.references) {
      const html = await readFile(path.resolve(reference.sourcePath), "utf8")
      const page = await browser.newPage({ viewport: { width: 900, height: 700 }, deviceScaleFactor: 1 })
      await page.setContent(html, { waitUntil: "load" })
      await page.addStyleTag({ content: "*, *::before, *::after { animation: none !important; transition: none !important; }" })
      const screenshot = await page.screenshot({ type: "png", fullPage: true })
      await page.close()
      await writeFile(path.resolve(reference.screenshotPath), screenshot)
      reference.screenshotDigest = fnv1a32(screenshot.toString("base64"))
    }
  } finally {
    await browser.close()
  }
  await mkdir(root, { recursive: true })
  await writeFile(registryPath, JSON.stringify(registry, null, 2) + "\n", "utf8")
  return registry
}

if (path.resolve(process.argv[1] || "") === path.resolve(fileURLToPath(import.meta.url))) {
  generateIndependentReferences().then((registry) => process.stdout.write(JSON.stringify(registry, null, 2) + "\n")).catch((error) => {
    process.stderr.write(String(error?.message || error) + "\n")
    process.exitCode = 1
  })
}

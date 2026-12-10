import { deflateSync, inflateSync } from "node:zlib"
import { chromium } from "playwright"

export const UI_IR_WEB_VISUAL_PROTOCOL_VERSION = "1.0"

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
}

function toBuffer(value) {
  if (Buffer.isBuffer(value)) return value
  if (value instanceof Uint8Array) return Buffer.from(value)
  throw new Error("PNG input must be a Buffer or Uint8Array")
}

function crc32(buffer) {
  let crc = 0xffffffff
  for (const byte of buffer) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb883b8 & -(crc & 1))
  }
  return (crc ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const body = Buffer.concat([Buffer.from(type), data])
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(body), 0)
  return Buffer.concat([length, body, checksum])
}

function encodePng(width, height, pixels) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 6
  const rows = []
  const rowLength = width * 4
  for (let row = 0; row < height; row += 1) {
    rows.push(Buffer.from([0]))
    rows.push(pixels.subarray(row * rowLength, (row + 1) * rowLength))
  }
  return Buffer.concat([
    PNG_SIGNATURE,
    pngChunk("IHDR", header),
    pngChunk("IDAT", deflateSync(Buffer.concat(rows))),
    pngChunk("IEND", Buffer.alloc(0)),
  ])
}

function normalizeRegion(region, width, height) {
  if (!isRecord(region)) return null
  const x = Math.max(0, Math.floor(Number(region.x || 0)))
  const y = Math.max(0, Math.floor(Number(region.y || 0)))
  const right = Math.min(width, Math.ceil(x + Number(region.width || 0)))
  const bottom = Math.min(height, Math.ceil(y + Number(region.height || 0)))
  if (right <= x || bottom <= y) return null
  return { id: String(region.id || region.uiIrId || "region"), x, y, width: right - x, height: bottom - y }
}

function measureRegion(region, changedMap, width) {
  let changed = 0
  for (let y = region.y; y < region.y + region.height; y += 1) {
    for (let x = region.x; x < region.x + region.width; x += 1) {
      if (changedMap[y * width + x]) changed += 1
    }
  }
  const total = region.width * region.height
  return {
    ...region,
    status: changed === 0 ? "pass" : "fail",
    changedPixels: changed,
    totalPixels: total,
    pixelDiffRate: total ? changed / total : 0,
  }
}

function paeth(left, above, upperLeft) {
  const estimate = left + above - upperLeft
  const leftDistance = Math.abs(estimate - left)
  const aboveDistance = Math.abs(estimate - above)
  const upperLeftDistance = Math.abs(estimate - upperLeft)
  if (leftDistance <= aboveDistance && leftDistance <= upperLeftDistance) return left
  if (aboveDistance <= upperLeftDistance) return above
  return upperLeft
}

function unfilter(raw, width, height, bytesPerPixel) {
  const rowLength = width * bytesPerPixel
  const expectedLength = height * (rowLength + 1)
  if (raw.length !== expectedLength) throw new Error("PNG scanline length is invalid")
  const output = Buffer.alloc(height * rowLength)
  let offset = 0
  for (let row = 0; row < height; row += 1) {
    const filter = raw[offset]
    offset += 1
    const rowStart = row * rowLength
    const previousStart = (row - 1) * rowLength
    for (let column = 0; column < rowLength; column += 1) {
      const value = raw[offset + column]
      const left = column >= bytesPerPixel ? output[rowStart + column - bytesPerPixel] : 0
      const above = row > 0 ? output[previousStart + column] : 0
      const upperLeft = row > 0 && column >= bytesPerPixel ? output[previousStart + column - bytesPerPixel] : 0
      if (filter === 0) output[rowStart + column] = value
      else if (filter === 1) output[rowStart + column] = (value + left) & 0xff
      else if (filter === 2) output[rowStart + column] = (value + above) & 0xff
      else if (filter === 3) output[rowStart + column] = (value + Math.floor((left + above) / 2)) & 0xff
      else if (filter === 4) output[rowStart + column] = (value + paeth(left, above, upperLeft)) & 0xff
      else throw new Error("PNG filter type is unsupported: " + filter)
    }
    offset += rowLength
  }
  return output
}

function decodePng(value) {
  const buffer = toBuffer(value)
  if (buffer.length < PNG_SIGNATURE.length || !buffer.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) throw new Error("PNG signature is invalid")
  let offset = PNG_SIGNATURE.length
  let width = 0
  let height = 0
  let bitDepth = 0
  let colorType = 0
  let interlace = 0
  const compressed = []
  while (offset + 12 <= buffer.length) {
    const length = buffer.readUInt32BE(offset)
    const type = buffer.toString("ascii", offset + 4, offset + 8)
    const start = offset + 8
    const end = start + length
    if (end + 4 > buffer.length) throw new Error("PNG chunk is truncated")
    const data = buffer.subarray(start, end)
    if (type === "IHDR") {
      if (data.length !== 13) throw new Error("PNG IHDR is invalid")
      width = data.readUInt32BE(0)
      height = data.readUInt32BE(4)
      bitDepth = data[8]
      colorType = data[9]
      interlace = data[12]
    } else if (type === "IDAT") compressed.push(data)
    else if (type === "IEND") break
    offset = end + 4
  }
  if (!width || !height) throw new Error("PNG dimensions are missing")
  if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2) || interlace !== 0) throw new Error("PNG format is unsupported; expected non-interlaced 8-bit RGB/RGBA")
  const bytesPerPixel = colorType === 6 ? 4 : 3
  const raw = inflateSync(Buffer.concat(compressed))
  const pixels = unfilter(raw, width, height, bytesPerPixel)
  if (bytesPerPixel === 4) return { width, height, pixels }
  const rgba = Buffer.alloc(width * height * 4)
  for (let index = 0; index < width * height; index += 1) {
    rgba[index * 4] = pixels[index * 3]
    rgba[index * 4 + 1] = pixels[index * 3 + 1]
    rgba[index * 4 + 2] = pixels[index * 3 + 2]
    rgba[index * 4 + 3] = 255
  }
  return { width, height, pixels: rgba }
}

export function createWebVisualConfig(options = {}) {
  return {
    version: UI_IR_WEB_VISUAL_PROTOCOL_VERSION,
    viewport: {
      width: Number(options.viewport?.width || 390),
      height: Number(options.viewport?.height || 844),
    },
    deviceScaleFactor: Number(options.deviceScaleFactor || options.viewport?.deviceScaleFactor || 1),
    browser: options.browser || "chromium",
    network: options.network || "offline",
    resources: options.resources || "offline",
    animations: options.animations || "disabled",
    fontFamily: options.fontFamily ?? null,
    threshold: Number.isFinite(options.threshold) ? Math.max(0, Number(options.threshold)) : 0,
    fullPage: options.fullPage !== false,
  }
}

export function comparePngBuffers(actualInput, expectedInput, options = {}) {
  let actual
  let expected
  try {
    actual = decodePng(actualInput)
    expected = decodePng(expectedInput)
  } catch (error) {
    return { version: UI_IR_WEB_VISUAL_PROTOCOL_VERSION, status: "unavailable", reason: error?.message || "PNG decode failed" }
  }
  if (actual.width !== expected.width || actual.height !== expected.height) {
    return {
      version: UI_IR_WEB_VISUAL_PROTOCOL_VERSION,
      status: "fail",
      reason: "dimensions differ",
      actual: { width: actual.width, height: actual.height },
      expected: { width: expected.width, height: expected.height },
    }
  }
  const threshold = Number.isFinite(options.threshold) ? Math.max(0, Number(options.threshold)) : 0
  let changedPixels = 0
  const changedMap = new Uint8Array(actual.width * actual.height)
  const diffPixels = Buffer.alloc(actual.pixels.length)
  for (let index = 0; index < actual.pixels.length; index += 4) {
    const difference = Math.max(
      Math.abs(actual.pixels[index] - expected.pixels[index]),
      Math.abs(actual.pixels[index + 1] - expected.pixels[index + 1]),
      Math.abs(actual.pixels[index + 2] - expected.pixels[index + 2]),
      Math.abs(actual.pixels[index + 3] - expected.pixels[index + 3]),
    )
    if (difference > threshold) {
      changedPixels += 1
      changedMap[index / 4] = 1
      diffPixels[index] = 255
      diffPixels[index + 3] = 255
    }
  }
  const totalPixels = actual.width * actual.height
  const regions = (Array.isArray(options.regions) ? options.regions : [])
    .map((region) => normalizeRegion(region, actual.width, actual.height))
    .filter(Boolean)
    .map((region) => measureRegion(region, changedMap, actual.width))
  return {
    version: UI_IR_WEB_VISUAL_PROTOCOL_VERSION,
    status: changedPixels === 0 ? "pass" : "fail",
    threshold,
    width: actual.width,
    height: actual.height,
    changedPixels,
    totalPixels,
    pixelDiffRate: totalPixels ? changedPixels / totalPixels : 0,
    regions,
    diffPngBase64: encodePng(actual.width, actual.height, diffPixels).toString("base64"),
  }
}

async function resolveRegions(page, regions, deviceScaleFactor = 1) {
  const resolved = []
  for (const region of Array.isArray(regions) ? regions : []) {
    if (region?.uiIrId) {
      const locator = page.locator('[data-ui-ir-id="' + String(region.uiIrId).replace(/"/g, '\\"') + '"]').first()
      const box = await locator.boundingBox()
      if (box) {
        resolved.push({
          id: String(region.id || region.uiIrId),
          uiIrId: String(region.uiIrId),
          x: box.x * deviceScaleFactor,
          y: box.y * deviceScaleFactor,
          width: box.width * deviceScaleFactor,
          height: box.height * deviceScaleFactor,
        })
        continue
      }
    }
    const normalized = normalizeRegion(region, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER)
    if (normalized) resolved.push(normalized)
  }
  return resolved
}

export async function captureWebScreenshot(artifact, options = {}) {
  const config = createWebVisualConfig(options)
  let browser
  try {
    browser = await chromium.launch({
      headless: options.headless !== false,
      ...(options.browserExecutablePath ? { executablePath: options.browserExecutablePath } : {}),
    })
    const page = await browser.newPage({ viewport: config.viewport, deviceScaleFactor: config.deviceScaleFactor })
    await page.setContent(String(artifact || ""), { waitUntil: "load" })
    await page.addStyleTag({ content: "*, *::before, *::after { animation: none !important; transition: none !important; caret-color: transparent !important; }" })
    if (config.fontFamily) await page.addStyleTag({ content: "* { font-family: " + config.fontFamily + " !important; }" })
    const regions = await resolveRegions(page, options.regions, config.deviceScaleFactor)
    const screenshot = await page.screenshot({ type: "png", fullPage: config.fullPage })
    const browserVersion = typeof browser.version === "function" ? browser.version() : null
    await page.close()
    await browser.close()
    return { version: UI_IR_WEB_VISUAL_PROTOCOL_VERSION, status: "pass", config, screenshot, regions, browserVersion }
  } catch (error) {
    await browser?.close().catch(() => {})
    return { version: UI_IR_WEB_VISUAL_PROTOCOL_VERSION, status: "unavailable", config, reason: error?.message || "browser screenshot is unavailable" }
  }
}

export async function runUiIrWebVisualCheck(artifact, expectedPng, options = {}) {
  if (expectedPng == null) {
    return {
      version: UI_IR_WEB_VISUAL_PROTOCOL_VERSION,
      status: "unavailable",
      config: createWebVisualConfig(options),
      reason: "reference screenshot was not supplied",
      comparison: null,
      artifacts: null,
      evidence: { browserAvailable: null, screenshotCaptured: false },
    }
  }
  const capture = await captureWebScreenshot(artifact, options)
  if (capture.status !== "pass") return { ...capture, comparison: null }
  const comparison = comparePngBuffers(capture.screenshot, expectedPng, { ...options, regions: capture.regions })
  let referencePngBase64 = null
  try {
    referencePngBase64 = toBuffer(expectedPng).toString("base64")
  } catch {
    // comparePngBuffers already reports malformed input as unavailable.
  }
  return {
    version: UI_IR_WEB_VISUAL_PROTOCOL_VERSION,
    status: comparison.status,
    config: capture.config,
    regions: capture.regions,
    comparison,
    artifacts: {
      actualPngBase64: capture.screenshot.toString("base64"),
      referencePngBase64,
      diffPngBase64: comparison.diffPngBase64,
    },
    evidence: { browserAvailable: true, screenshotCaptured: true },
  }
}

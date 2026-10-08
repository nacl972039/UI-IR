import test from "node:test"
import assert from "node:assert/strict"
import { deflateSync } from "node:zlib"
import {
  UI_IR_WEB_VISUAL_PROTOCOL_VERSION,
  createWebVisualConfig,
  comparePngBuffers,
  captureWebScreenshot,
  runUiIrWebVisualCheck,
} from "../src/visual-web.js"

function crc32(buffer) {
  let crc = 0xffffffff
  for (const byte of buffer) {
    crc ^= byte
    for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1))
  }
  return (crc ^ 0xffffffff) >>> 0
}

function chunk(type, data) {
  const typeBytes = Buffer.from(type)
  const body = Buffer.concat([typeBytes, data])
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(body), 0)
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length, 0)
  return Buffer.concat([length, body, checksum])
}

function png(width, height, pixels) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 6
  const rows = []
  for (let row = 0; row < height; row += 1) {
    rows.push(Buffer.from([0]))
    rows.push(Buffer.from(pixels.slice(row * width * 4, (row + 1) * width * 4)))
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))])
}

function pngRgb(width, height, pixels) {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = 2
  const rows = []
  for (let row = 0; row < height; row += 1) {
    rows.push(Buffer.from([0]))
    rows.push(Buffer.from(pixels.slice(row * width * 3, (row + 1) * width * 3)))
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", header), chunk("IDAT", deflateSync(Buffer.concat(rows))), chunk("IEND", Buffer.alloc(0))])
}

test("creates a fixed Web visual configuration", () => {
  const config = createWebVisualConfig({ viewport: { width: 800, height: 600 }, deviceScaleFactor: 2 })
  assert.equal(config.version, UI_IR_WEB_VISUAL_PROTOCOL_VERSION)
  assert.deepEqual(config.viewport, { width: 800, height: 600 })
  assert.equal(config.deviceScaleFactor, 2)
  assert.equal(config.network, "offline")
  assert.equal(config.animations, "disabled")
})

test("compares PNG pixels deterministically and reports changed pixel rate", () => {
  const expected = png(2, 1, [255, 0, 0, 255, 0, 0, 255, 255])
  const actual = png(2, 1, [255, 0, 0, 255, 0, 255, 0, 255])
  const pass = comparePngBuffers(expected, expected)
  const fail = comparePngBuffers(actual, expected)
  assert.equal(pass.status, "pass")
  assert.equal(pass.pixelDiffRate, 0)
  assert.equal(fail.status, "fail")
  assert.equal(fail.changedPixels, 1)
  assert.equal(fail.pixelDiffRate, 0.5)
})

test("keeps malformed or unsupported screenshots unavailable", () => {
  const result = comparePngBuffers(Buffer.from("not a png"), Buffer.from("not a png"))
  assert.equal(result.status, "unavailable")
  assert.match(result.reason, /PNG/)
})

test("keeps missing or undecodable visual references unavailable", async () => {
  const artifact = "<!doctype html><html><body><main>Visual</main></body></html>"
  const missing = await runUiIrWebVisualCheck(artifact)
  assert.equal(missing.status, "unavailable")
  assert.match(missing.reason, /reference/i)

  const malformed = await runUiIrWebVisualCheck(artifact, Buffer.from("not a png"))
  assert.equal(malformed.status, "unavailable")
  assert.match(malformed.comparison.reason, /PNG/)
})

test("reports dimension changes as visual failures", () => {
  const one = png(1, 1, [255, 0, 0, 255])
  const two = png(2, 1, [255, 0, 0, 255, 255, 0, 0, 255])
  const result = comparePngBuffers(one, two)
  assert.equal(result.status, "fail")
  assert.equal(result.reason, "dimensions differ")
})

test("supports RGB PNGs, thresholds, and deterministic region attribution", () => {
  const expected = pngRgb(2, 1, [100, 100, 100, 0, 0, 0])
  const actual = pngRgb(2, 1, [100, 100, 100, 8, 0, 0])
  const thresholdPass = comparePngBuffers(actual, expected, { threshold: 8 })
  const thresholdFail = comparePngBuffers(actual, expected, {
    threshold: 0,
    regions: [
      { id: "left", x: 0, y: 0, width: 1, height: 1 },
      { id: "right", x: 1, y: 0, width: 1, height: 1 },
    ],
  })

  assert.equal(thresholdPass.status, "pass")
  assert.equal(thresholdFail.status, "fail")
  assert.equal(thresholdFail.regions[0].changedPixels, 0)
  assert.equal(thresholdFail.regions[1].changedPixels, 1)
  assert.match(thresholdFail.diffPngBase64, /^[A-Za-z0-9+/]+=*$/)
})

test("captures declared UI-IR regions from browser bounding boxes", async () => {
  const artifact = "<!doctype html><html><body><main data-ui-ir-id=\"panel\" style=\"width:40px;height:20px\">Panel</main></body></html>"
  const capture = await captureWebScreenshot(artifact, {
    viewport: { width: 120, height: 80 },
    fullPage: true,
    regions: [{ id: "panel", uiIrId: "panel" }],
  })

  assert.equal(capture.status, "pass")
  assert.equal(capture.regions[0].id, "panel")
  assert.equal(capture.regions[0].width, 40)
  assert.equal(capture.regions[0].height, 20)
})

test("scales UI-IR bounding-box regions to screenshot pixels", async () => {
  const artifact = "<!doctype html><html><body><main data-ui-ir-id=\"panel\" style=\"width:40px;height:20px\">Panel</main></body></html>"
  const capture = await captureWebScreenshot(artifact, {
    viewport: { width: 120, height: 80 },
    deviceScaleFactor: 2,
    fullPage: true,
    regions: [{ id: "panel", uiIrId: "panel" }],
  })
  assert.equal(capture.status, "pass")
  assert.equal(capture.regions[0].width, 80)
  assert.equal(capture.regions[0].height, 40)
})

test("captures a real Web screenshot and self-compares under the fixed protocol", async () => {
  const artifact = "<!doctype html><html><body><main style=\"width:40px;height:20px;background:#fff\">Visual</main></body></html>"
  const capture = await captureWebScreenshot(artifact, { viewport: { width: 120, height: 80 }, fullPage: true })
  assert.equal(capture.status, "pass")
  assert.equal(capture.config.network, "offline")
  const result = await runUiIrWebVisualCheck(artifact, capture.screenshot, { viewport: { width: 120, height: 80 }, fullPage: true })
  assert.equal(result.status, "pass")
  assert.equal(result.comparison.pixelDiffRate, 0)
})

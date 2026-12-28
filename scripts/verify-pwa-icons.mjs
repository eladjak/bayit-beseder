#!/usr/bin/env node
/**
 * Focused regression check for Bayit BeSeder PWA icons, manifest icon metadata,
 * and service worker cache version.
 * Zero external dependencies — parses PNG/JPEG headers directly.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const publicDir = path.join(repoRoot, "public");

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG_SIGNATURE = Buffer.from([0xff, 0xd8, 0xff]);

function inspectImage(filePath) {
  if (!fs.existsSync(filePath)) {
    return { exists: false };
  }
  const buf = fs.readFileSync(filePath);
  if (buf.length < 24) {
    return { exists: true, sizeBytes: buf.length, format: "UNKNOWN", width: null, height: null };
  }
  if (buf.subarray(0, 8).equals(PNG_SIGNATURE)) {
    const chunkType = buf.subarray(12, 16).toString("ascii");
    if (chunkType !== "IHDR") {
      return { exists: true, sizeBytes: buf.length, format: "PNG_INVALID_IHDR", width: null, height: null };
    }
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    return { exists: true, sizeBytes: buf.length, format: "image/png", width, height };
  }
  if (buf.subarray(0, 3).equals(JPEG_SIGNATURE)) {
    let i = 2;
    let width = null;
    let height = null;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) break;
      const marker = buf[i + 1];
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        height = buf.readUInt16BE(i + 5);
        width = buf.readUInt16BE(i + 7);
        break;
      }
      const len = buf.readUInt16BE(i + 2);
      i += 2 + len;
    }
    return { exists: true, sizeBytes: buf.length, format: "image/jpeg", width, height };
  }
  return { exists: true, sizeBytes: buf.length, format: "UNKNOWN", width: null, height: null };
}

const failures = [];
const checks = [];

function assert(condition, label, detail = "") {
  if (condition) {
    checks.push(`PASS: ${label}${detail ? ` (${detail})` : ""}`);
  } else {
    failures.push(`FAIL: ${label}${detail ? ` (${detail})` : ""}`);
  }
}

// 1. Manifest structure & icon declarations
const manifestPath = path.join(publicDir, "manifest.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
assert(Array.isArray(manifest.icons) && manifest.icons.length === 3, "manifest declares 3 install icons", `found ${manifest.icons?.length ?? 0}`);

for (const entry of manifest.icons ?? []) {
  const rel = entry.src.replace(/^\//, "");
  const abs = path.join(publicDir, rel);
  const info = inspectImage(abs);
  const [expW, expH] = String(entry.sizes || "").split("x").map(Number);

  assert(info.exists, `manifest icon exists: ${entry.src} [${entry.purpose}]`);
  assert(
    info.format === entry.type,
    `manifest icon format matches declared type: ${entry.src} [${entry.purpose}]`,
    `expected ${entry.type}, got ${info.format}`
  );
  assert(
    info.width === expW && info.height === expH,
    `manifest icon dimensions match declared sizes: ${entry.src} [${entry.purpose}]`,
    `expected ${expW}x${expH}, got ${info.width}x${info.height}`
  );
}

// 2. Shortcut icons match real files & sizes
for (const shortcut of manifest.shortcuts ?? []) {
  for (const icon of shortcut.icons ?? []) {
    const rel = icon.src.replace(/^\//, "");
    const abs = path.join(publicDir, rel);
    const info = inspectImage(abs);
    const [expW, expH] = String(icon.sizes || "").split("x").map(Number);
    assert(
      info.exists && info.format === "image/png" && info.width === expW && info.height === expH,
      `shortcut icon valid PNG & size: ${shortcut.url} -> ${icon.src}`,
      `expected image/png ${expW}x${expH}, got ${info.format} ${info.width}x${info.height}`
    );
  }
}

// 3. iOS apple-touch-icon.png (180x180 true PNG)
const applePath = path.join(publicDir, "icons", "apple-touch-icon.png");
const appleInfo = inspectImage(applePath);
assert(appleInfo.exists, "iOS touch icon exists: /icons/apple-touch-icon.png");
assert(
  appleInfo.format === "image/png",
  "iOS touch icon is true PNG",
  `expected image/png, got ${appleInfo.format}`
);
assert(
  appleInfo.width === 180 && appleInfo.height === 180,
  "iOS touch icon dimensions are 180x180",
  `expected 180x180, got ${appleInfo.width}x${appleInfo.height}`
);

// 4. Service worker cache version bumped past v7 so stale cached icons invalidate
const swPath = path.join(publicDir, "sw.js");
const swSrc = fs.readFileSync(swPath, "utf8");
const verMatch = swSrc.match(/const\s+CACHE_VERSION\s*=\s*["']v(\d+)["']/);
const cacheVer = verMatch ? Number(verMatch[1]) : null;
assert(
  cacheVer !== null && cacheVer >= 8,
  "service worker CACHE_VERSION bumped past v7",
  `found ${verMatch ? `v${cacheVer}` : "missing"}`
);

for (const line of checks) console.log(line);
for (const line of failures) console.error(line);

if (failures.length > 0) {
  console.error(`\nFAILED: ${failures.length} check(s) failed, ${checks.length} passed.`);
  process.exit(1);
}
console.log(`\nALL PASSED: ${checks.length} check(s) passed.`);

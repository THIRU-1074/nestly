// Proves that the browser's crypto module (web/src/crypto, WebCrypto) and the server-side Java twin
// (dev.thiru.nestly.crypto.E2e, used by the demo seed and tests) speak exactly the same envelope
// format, in both directions:
//   Java -> WebCrypto: Java makes a member key (PBKDF2 password wrap), a key wrap, a sealed message and
//                      a recovery wrap; the real web module opens them.
//   WebCrypto -> Java: the web module makes the same kinds of envelopes (plus an encrypted file);
//                      scripts/CryptoInterop.java opens them with E2e and checks the server's shape rules.
//
// Run from the project root after `mvn -q compile` (or any mvn test run):  node scripts/crypto-interop.mjs
// It bundles the TypeScript module with the esbuild that Vite already ships (no new dependency).
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const classes = join(root, "target", "classes");
let failures = 0;

function check(name, cond) {
  console.log(`${cond ? "PASS" : "FAIL"}  js:   ${name}`);
  if (!cond) failures++;
}

if (!existsSync(join(classes, "dev", "thiru", "nestly", "crypto", "E2e.class"))) {
  console.error("target/classes has no E2e.class: run `mvn -q compile` first.");
  process.exit(2);
}

// ------------------------------------------------------------------ load the real web module
const work = mkdtempSync(join(tmpdir(), "nestly-interop-"));
const entry = join(work, "entry.ts");
writeFileSync(
  entry,
  [
    `export * from ${JSON.stringify(join(root, "web/src/crypto/envelope.ts").replace(/\\/g, "/"))};`,
    `export * from ${JSON.stringify(join(root, "web/src/crypto/recovery.ts").replace(/\\/g, "/"))};`,
    `export * from ${JSON.stringify(join(root, "web/src/crypto/encoding.ts").replace(/\\/g, "/"))};`,
  ].join("\n"),
);
const require = createRequire(join(root, "web", "package.json"));
const esbuild = require("esbuild");
const out = join(work, "crypto.mjs");
await esbuild.build({ entryPoints: [entry], bundle: true, format: "esm", platform: "neutral", outfile: out, logLevel: "error" });
const web = await import(pathToFileURL(out).href);

// ------------------------------------------------------------------ helpers
function java(args) {
  return execFileSync("java", ["-Xmx384m", "-cp", classes, join(root, "scripts", "CryptoInterop.java"), ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
}

function parseProps(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const i = line.indexOf("=");
    if (i <= 0) continue;
    out[line.slice(0, i)] = line.slice(i + 1).replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
  }
  return out;
}

function props(obj) {
  // java.util.Properties format; \uXXXX for anything outside printable ASCII.
  return Object.entries(obj)
    .map(([k, v]) => `${k}=${String(v).replace(/[^\x20-\x7e]|\\/g, (c) => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"))}`)
    .join("\n");
}

const hex = (b) => Buffer.from(b).toString("hex");
const unhex = (h) => new Uint8Array(Buffer.from(h, "hex"));
const pw = (p, prefix) => ({ v: 1, kdf: "PBKDF2-SHA256", iter: Number(p[`${prefix}.iter`]), salt: p[`${prefix}.salt`], iv: p[`${prefix}.iv`], ct: p[`${prefix}.ct`] });
const kw = (p, prefix) => ({ to: p[`${prefix}.to`], epk: p[`${prefix}.epk`], salt: p[`${prefix}.salt`], iv: p[`${prefix}.iv`], ct: p[`${prefix}.ct`] });

try {
  // ---------------------------------------------------------------- Java -> WebCrypto
  console.log("Java -> WebCrypto");
  const j = parseProps(java(["make"]));
  check("key id of a Java SPKI matches", (await web.keyId(j["member.spki"])) === j["member.keyId"]);
  const d = await web.passwordUnwrap(pw(j, "member.privateWrap"), j.password);
  check("PBKDF2-SHA256 (600k, non-ASCII password) unwraps the Java member key", hex(d) === j["member.d"]);
  const javaPrivate = await web.importPrivate(d, j["member.spki"]);
  check("the unwrapped scalar imports as a non-extractable P-256 key", javaPrivate.extractable === false);
  check("the imported private key matches the Java public key", await web.keyMatches(javaPrivate, j["member.spki"]));
  const secret = await web.unwrapSecret(kw(j, "wrap"), javaPrivate);
  check("ECDH + HKDF + AES-GCM unwraps a Java KeyWrap", hex(secret) === j.secret);
  const text = new TextDecoder().decode(await web.open(secret, { v: 1, k: Number(j["sealed.k"]), iv: j["sealed.iv"], ct: j["sealed.ct"] }));
  check("AES-GCM opens a Java Sealed message (UTF-8)", text === j.text);
  check("recovery code normalisation matches Java", web.normalizeRecoveryCode(j["recovery.code"]) === j["recovery.normalized"]);
  const rd = await web.passwordUnwrap(pw(j, "recovery.wrap"), web.normalizeRecoveryCode("ABCD EFGH JKMN PQRS TVWX YZO1 2345"));
  check("a Java recovery wrap opens with the code typed differently (spaces, O for 0)", hex(rd) === j["member.d"]);
  let wrongRejected = false;
  try {
    await web.passwordUnwrap(pw(j, "member.privateWrap"), "wrong password!!");
  } catch {
    wrongRejected = true;
  }
  check("a wrong password fails authentication", wrongRejected);

  // ---------------------------------------------------------------- WebCrypto -> Java
  console.log("WebCrypto -> Java");
  const mine = await web.generateKeyPair();
  const shared = web.newContentKey();
  const sealedText = "Hello from WebCrypto: room B-201, ID XXXX ✓ ₹";
  const sealed = await web.seal(shared, new TextEncoder().encode(sealedText), 3);
  const recoveryCode = web.generateRecoveryCode();
  check("generated recovery codes look right (7 groups of 4)", /^([0-9A-HJKMNP-TV-Z]{4}-){6}[0-9A-HJKMNP-TV-Z]{4}$/.test(recoveryCode));
  const pngBytes = unhex("89504e470d0a1a0a0000000d4948445200000001000000010806000000");
  const header = new TextEncoder().encode(JSON.stringify({ type: "image/png", name: "proof.png" }));
  const plainFile = new Uint8Array(2 + header.length + pngBytes.length);
  plainFile[0] = header.length >> 8;
  plainFile[1] = header.length & 0xff;
  plainFile.set(header, 2);
  plainFile.set(pngBytes, 2 + header.length);
  const fileKey = web.newContentKey();
  const enc = await web.encryptWithIv(fileKey, plainFile);
  const fields = {
    password: j.password,
    "js.spki": mine.publicKey,
    "js.keyId": await web.keyId(mine.publicKey),
    "js.d": hex(mine.d),
    secret: hex(shared),
    text: sealedText,
    "sealed.k": sealed.k,
    "sealed.iv": sealed.iv,
    "sealed.ct": sealed.ct,
    "java.d": j["member.d"],
    "recovery.code": recoveryCode,
    "recovery.normalized": web.normalizeRecoveryCode(recoveryCode),
    "recovery.typed": recoveryCode.toLowerCase().replace(/-/g, " "),
    "file.iv": enc.iv,
    "file.ct": web.toB64(enc.ct),
    "file.bytes": hex(pngBytes),
  };
  const add = (prefix, obj) => Object.entries(obj).forEach(([k, v]) => (fields[`${prefix}.${k}`] = v));
  add("js.privateWrap", await web.passwordWrap(mine.d, j.password));
  add("wrapToJs", await web.wrapSecret(shared, mine.publicKey));
  add("wrapToJava", await web.wrapSecret(shared, j["member.spki"]));
  add("recovery.wrap", await web.passwordWrap(mine.d, web.normalizeRecoveryCode(recoveryCode)));
  add("file.wrap", await web.wrapSecret(fileKey, mine.publicKey));
  const file = join(work, "from-webcrypto.properties");
  writeFileSync(file, props(fields), "utf8");
  try {
    process.stdout.write(java(["check", file]));
  } catch (e) {
    process.stdout.write(String(e.stdout ?? ""));
    failures++;
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}

console.log(failures === 0 ? "\nINTEROP OK (Java <-> WebCrypto)" : `\n${failures} INTEROP FAILURES`);
process.exit(failures ? 1 : 0);

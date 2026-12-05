import dev.thiru.nestly.crypto.E2e;
import java.io.FileReader;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.PrivateKey;
import java.util.Arrays;
import java.util.HexFormat;
import java.util.Properties;

/**
 * The Java half of scripts/crypto-interop.mjs, run with the single-file launcher against the
 * compiled server classes: {@code java -cp target/classes scripts/CryptoInterop.java make|check FILE}.
 *
 * <ul>
 *   <li>{@code make}: prints Java-made envelopes (properties format) for the browser code to open.
 *   <li>{@code check FILE}: opens browser-made envelopes from FILE with the Java code; prints PASS/FAIL
 *       lines and exits 1 on any failure.
 * </ul>
 */
public final class CryptoInterop {
    private static final HexFormat HEX = HexFormat.of();
    private static int failures = 0;

    public static void main(String[] args) throws Exception {
        if (args.length >= 1 && args[0].equals("make")) {
            make(args.length > 1 ? args[1] : "pässwörd-ü✓ 10+");
        } else if (args.length >= 2 && args[0].equals("check")) {
            check(args[1]);
        } else {
            System.err.println("usage: make [password] | check FILE");
            System.exit(2);
        }
    }

    private static void put(String k, String v) {
        // Properties-style output; values are base64 / hex / plain ASCII-escaped text.
        StringBuilder sb = new StringBuilder();
        for (char c : v.toCharArray()) {
            if (c < 0x20 || c > 0x7e || c == '\\') {
                sb.append(String.format("\\u%04x", (int) c));
            } else {
                sb.append(c);
            }
        }
        System.out.println(k + "=" + sb);
    }

    private static void putWrap(String prefix, E2e.KeyWrap w) {
        put(prefix + ".to", w.to());
        put(prefix + ".epk", w.epk());
        put(prefix + ".salt", w.salt());
        put(prefix + ".iv", w.iv());
        put(prefix + ".ct", w.ct());
    }

    private static void putPasswordWrap(String prefix, E2e.PasswordWrap w) {
        put(prefix + ".iter", String.valueOf(w.iter()));
        put(prefix + ".salt", w.salt());
        put(prefix + ".iv", w.iv());
        put(prefix + ".ct", w.ct());
    }

    /** Java -> WebCrypto: a member key (password wrap), a key wrap, a sealed message and a recovery wrap. */
    private static void make(String password) {
        KeyPair kp = E2e.newKeyPair();
        String spki = E2e.spki(kp.getPublic());
        byte[] d = E2e.scalar(kp.getPrivate());
        byte[] secret = E2e.random(32);
        put("password", password);
        put("member.spki", spki);
        put("member.keyId", E2e.keyId(spki));
        put("member.d", HEX.formatHex(d));
        putPasswordWrap("member.privateWrap", E2e.passwordWrap(d, password));
        put("secret", HEX.formatHex(secret));
        putWrap("wrap", E2e.wrap(secret, spki));
        String text = "Hello from Java: ₹8,500 paid, flat 3B ✓";
        put("text", text);
        E2e.Sealed s = E2e.seal(secret, text.getBytes(StandardCharsets.UTF_8), 7);
        put("sealed.k", String.valueOf(s.k()));
        put("sealed.iv", s.iv());
        put("sealed.ct", s.ct());
        String code = "abcd-efgh-jkmn-pqrs-tvwx-yz01-2345";
        put("recovery.code", code);
        put("recovery.normalized", E2e.normalizeRecoveryCode(code));
        putPasswordWrap("recovery.wrap", E2e.passwordWrap(d, E2e.normalizeRecoveryCode(code)));
    }

    private static void ok(String name, boolean cond) {
        System.out.println((cond ? "PASS" : "FAIL") + "  java: " + name);
        if (!cond) {
            failures++;
        }
    }

    private static E2e.KeyWrap wrap(Properties p, String prefix) {
        return new E2e.KeyWrap(p.getProperty(prefix + ".to"), p.getProperty(prefix + ".epk"), p.getProperty(prefix + ".salt"),
                p.getProperty(prefix + ".iv"), p.getProperty(prefix + ".ct"));
    }

    private static E2e.PasswordWrap passwordWrap(Properties p, String prefix) {
        return new E2e.PasswordWrap(1, E2e.KDF, Integer.parseInt(p.getProperty(prefix + ".iter")), p.getProperty(prefix + ".salt"),
                p.getProperty(prefix + ".iv"), p.getProperty(prefix + ".ct"));
    }

    /** WebCrypto -> Java: opens everything the browser code made. */
    private static void check(String file) throws Exception {
        Properties p = new Properties();
        try (FileReader r = new FileReader(file, StandardCharsets.UTF_8)) {
            p.load(r);
        }
        String password = p.getProperty("password");
        String jsSpki = p.getProperty("js.spki");
        byte[] jsD = HEX.parseHex(p.getProperty("js.d"));
        byte[] secret = HEX.parseHex(p.getProperty("secret"));

        ok("key id of a WebCrypto SPKI matches", E2e.keyId(jsSpki).equals(p.getProperty("js.keyId")));
        ok("WebCrypto public key parses as P-256", E2e.validPublicKey(jsSpki));
        E2e.PasswordWrap pw = passwordWrap(p, "js.privateWrap");
        ok("WebCrypto PasswordWrap passes the server shape check", E2e.validPasswordWrap(pw));
        ok("PBKDF2 (non-ASCII password) unwraps the WebCrypto member key", Arrays.equals(E2e.passwordUnwrap(pw, password), jsD));

        PrivateKey jsKey = E2e.privateKey(jsD);
        E2e.KeyWrap toJs = wrap(p, "wrapToJs");
        ok("WebCrypto KeyWrap passes the server shape check", E2e.validWrap(toJs));
        ok("ECDH+HKDF unwrap of a WebCrypto wrap (to a WebCrypto key)", Arrays.equals(E2e.unwrap(toJs, jsKey), secret));

        PrivateKey javaKey = E2e.privateKey(HEX.parseHex(p.getProperty("java.d")));
        ok("ECDH+HKDF unwrap of a WebCrypto wrap to a Java-made key", Arrays.equals(E2e.unwrap(wrap(p, "wrapToJava"), javaKey), secret));

        E2e.Sealed s = new E2e.Sealed(1, Integer.parseInt(p.getProperty("sealed.k")), p.getProperty("sealed.iv"), p.getProperty("sealed.ct"));
        ok("WebCrypto Sealed passes the server shape check", E2e.validSealed(s, 10_000));
        ok("AES-GCM opens a WebCrypto Sealed message",
                new String(E2e.open(secret, s), StandardCharsets.UTF_8).equals(p.getProperty("text")));

        E2e.PasswordWrap rw = passwordWrap(p, "recovery.wrap");
        ok("recovery code normalisation matches", E2e.normalizeRecoveryCode(p.getProperty("recovery.code")).equals(p.getProperty("recovery.normalized")));
        ok("a WebCrypto recovery wrap opens with the typed code",
                Arrays.equals(E2e.passwordUnwrap(rw, E2e.normalizeRecoveryCode(p.getProperty("recovery.typed"))), jsD));

        // A WebCrypto-made file: [u16 header length][header JSON][bytes], sealed with the envelope IV.
        E2e.Sealed sealedFile = new E2e.Sealed(1, null, p.getProperty("file.iv"), p.getProperty("file.ct"));
        byte[] fileKey = E2e.unwrap(wrap(p, "file.wrap"), jsKey);
        byte[] plain = E2e.open(fileKey, sealedFile);
        int len = ((plain[0] & 0xff) << 8) | (plain[1] & 0xff);
        String header = new String(plain, 2, len, StandardCharsets.UTF_8);
        byte[] body = Arrays.copyOfRange(plain, 2 + len, plain.length);
        ok("a WebCrypto-sealed file opens with its header", header.contains("\"type\":\"image/png\"")
                && HEX.formatHex(body).equals(p.getProperty("file.bytes")));

        System.out.println(failures == 0 ? "JAVA CHECKS PASSED" : failures + " JAVA CHECKS FAILED");
        System.exit(failures == 0 ? 0 : 1);
    }
}

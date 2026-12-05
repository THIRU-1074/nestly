package dev.thiru.nestly.crypto;

import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.AlgorithmParameters;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.MessageDigest;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.SecureRandom;
import java.security.interfaces.ECPrivateKey;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.ECParameterSpec;
import java.security.spec.ECPrivateKeySpec;
import java.security.spec.X509EncodedKeySpec;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;
import javax.crypto.Cipher;
import javax.crypto.KeyAgreement;
import javax.crypto.Mac;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.PBEKeySpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * Nestly's end-to-end envelope format, the Java twin of {@code web/src/crypto/}. The server never
 * holds a key that opens user data: this class exists so the demo seed can create real encrypted
 * records without a browser, so tests can act like a browser, and so the API can check the
 * <em>shape</em> of envelopes it stores. Every binary field is standard base64 (with padding).
 *
 * <ul>
 *   <li><b>Sealed</b> {@code {v:1, iv, ct}} (DM messages add {@code k}, the channel key generation):
 *       AES-256-GCM, 12-byte random IV, 128-bit tag appended to {@code ct}, no AAD.
 *   <li><b>KeyWrap</b> {@code {to, epk, salt, iv, ct}}: a 32-byte secret (a content key or a private
 *       scalar) for one recipient P-256 key. ECIES: an ephemeral P-256 pair, ECDH with the recipient
 *       (the 32-byte x coordinate), HKDF-SHA256 with a random 16-byte salt and info
 *       {@code "nestly-wrap-v1"} to a 32-byte AES key, AES-256-GCM over the secret. {@code to} is the
 *       recipient's key id, {@code epk} the ephemeral SPKI.
 *   <li><b>PasswordWrap</b> {@code {v:1, kdf:"PBKDF2-SHA256", iter:600000, salt, iv, ct}}: a 32-byte
 *       secret under PBKDF2-SHA256(password, 16-byte salt, 600,000) to an AES-256-GCM key. Used for a
 *       member's private key (password) and the PG's recovery wrap (recovery code).
 * </ul>
 *
 * Public keys are base64 SPKI of P-256 keys. A key id is the first 16 bytes of SHA-256(SPKI) in
 * lowercase hex. A private key travels only as its 32-byte big-endian scalar {@code d}, so Java and
 * WebCrypto (which imports it as a JWK) agree on it without PKCS#8 quirks.
 */
public final class E2e {
    public static final int VERSION = 1;
    public static final int PBKDF2_ITERATIONS = 600_000;
    public static final String KDF = "PBKDF2-SHA256";
    public static final String WRAP_INFO = "nestly-wrap-v1";
    public static final int KEY_BYTES = 32;
    public static final int IV_BYTES = 12;
    public static final int SALT_BYTES = 16;
    public static final int TAG_BYTES = 16;

    private static final SecureRandom RNG = new SecureRandom();
    private static final Pattern KEY_ID = Pattern.compile("[0-9a-f]{32}");
    private static final ECParameterSpec P256 = p256();
    /** PBKDF2 results for the demo seed only (fixed demo salts), so a test JVM derives each once. */
    private static final Map<String, byte[]> DERIVED = new ConcurrentHashMap<>();

    /** AES-GCM ciphertext under a content key. {@code k} is set only on DM messages. */
    public record Sealed(Integer v, Integer k, String iv, String ct) {}

    /** A 32-byte secret wrapped for one recipient public key (ECIES, see class doc). */
    public record KeyWrap(String to, String epk, String salt, String iv, String ct) {}

    /** A 32-byte secret wrapped with a password- or recovery-code-derived key. */
    public record PasswordWrap(Integer v, String kdf, Integer iter, String salt, String iv, String ct) {}

    /** An encrypted file's metadata: the content IV and the content key's wraps. */
    public record FileEnvelope(Integer v, String iv, List<KeyWrap> wraps) {}

    private E2e() {}

    // ------------------------------------------------------------------ encoding

    public static byte[] random(int n) {
        byte[] b = new byte[n];
        RNG.nextBytes(b);
        return b;
    }

    public static String b64(byte[] b) {
        return Base64.getEncoder().encodeToString(b);
    }

    /** Strict base64 decode; throws IllegalArgumentException for anything else (null included). */
    public static byte[] unb64(String s) {
        if (s == null) {
            throw new IllegalArgumentException("missing base64");
        }
        return Base64.getDecoder().decode(s);
    }

    public static byte[] utf8(String s) {
        return s.getBytes(StandardCharsets.UTF_8);
    }

    // ------------------------------------------------------------------ keys

    private static ECParameterSpec p256() {
        try {
            AlgorithmParameters p = AlgorithmParameters.getInstance("EC");
            p.init(new ECGenParameterSpec("secp256r1"));
            return p.getParameterSpec(ECParameterSpec.class);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException("P-256 is not available", e);
        }
    }

    public static KeyPair newKeyPair() {
        try {
            KeyPairGenerator g = KeyPairGenerator.getInstance("EC");
            g.initialize(new ECGenParameterSpec("secp256r1"), RNG);
            return g.generateKeyPair();
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    /** base64 SPKI of a public key. */
    public static String spki(PublicKey key) {
        return b64(key.getEncoded());
    }

    /** Parses base64 SPKI and checks it is a P-256 key; IllegalArgumentException otherwise. */
    public static ECPublicKey publicKey(String spkiB64) {
        try {
            byte[] der = unb64(spkiB64);
            if (der.length > 200) {
                throw new IllegalArgumentException("public key too long");
            }
            PublicKey k = KeyFactory.getInstance("EC").generatePublic(new X509EncodedKeySpec(der));
            if (!(k instanceof ECPublicKey ec) || !sameCurve(ec.getParams())) {
                throw new IllegalArgumentException("not a P-256 key");
            }
            return ec;
        } catch (GeneralSecurityException | ClassCastException e) {
            throw new IllegalArgumentException("not a P-256 public key", e);
        }
    }

    private static boolean sameCurve(ECParameterSpec p) {
        return p.getCurve().equals(P256.getCurve()) && p.getOrder().equals(P256.getOrder())
                && p.getGenerator().equals(P256.getGenerator());
    }

    public static boolean validPublicKey(String spkiB64) {
        try {
            publicKey(spkiB64);
            return true;
        } catch (RuntimeException e) {
            return false;
        }
    }

    /** First 16 bytes of SHA-256(SPKI), lowercase hex. */
    public static String keyId(String spkiB64) {
        return HexFormat.of().formatHex(sha256(unb64(spkiB64)), 0, 16);
    }

    public static boolean validKeyId(String s) {
        return s != null && KEY_ID.matcher(s).matches();
    }

    /** The private scalar as exactly 32 big-endian bytes. */
    public static byte[] scalar(PrivateKey key) {
        BigInteger s = ((ECPrivateKey) key).getS();
        byte[] raw = s.toByteArray();
        byte[] out = new byte[KEY_BYTES];
        int n = Math.min(raw.length, KEY_BYTES);
        System.arraycopy(raw, raw.length - n, out, KEY_BYTES - n, n);
        return out;
    }

    public static PrivateKey privateKey(byte[] d) {
        try {
            return KeyFactory.getInstance("EC").generatePrivate(new ECPrivateKeySpec(new BigInteger(1, d), P256));
        } catch (GeneralSecurityException e) {
            throw new IllegalArgumentException("not a P-256 private scalar", e);
        }
    }

    // ------------------------------------------------------------------ primitives

    public static byte[] sha256(byte[] in) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(in);
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    static byte[] ecdh(PrivateKey mine, PublicKey theirs) {
        try {
            KeyAgreement ka = KeyAgreement.getInstance("ECDH");
            ka.init(mine);
            ka.doPhase(theirs, true);
            return ka.generateSecret();
        } catch (GeneralSecurityException e) {
            throw new IllegalArgumentException("key agreement failed", e);
        }
    }

    /** RFC 5869 HKDF-SHA256 (the JDK 21 has no HKDF API; WebCrypto's HKDF gives the same bytes). */
    static byte[] hkdf(byte[] ikm, byte[] salt, byte[] info, int length) {
        try {
            Mac mac = Mac.getInstance("HmacSHA256");
            mac.init(new SecretKeySpec(salt.length == 0 ? new byte[32] : salt, "HmacSHA256"));
            byte[] prk = mac.doFinal(ikm);
            mac.init(new SecretKeySpec(prk, "HmacSHA256"));
            byte[] out = new byte[length];
            byte[] t = new byte[0];
            int pos = 0;
            for (int i = 1; pos < length; i++) {
                mac.update(t);
                mac.update(info);
                mac.update((byte) i);
                t = mac.doFinal();
                int n = Math.min(t.length, length - pos);
                System.arraycopy(t, 0, out, pos, n);
                pos += n;
            }
            return out;
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    static byte[] gcm(int mode, byte[] key, byte[] iv, byte[] in) {
        try {
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(mode, new SecretKeySpec(key, "AES"), new GCMParameterSpec(TAG_BYTES * 8, iv));
            return c.doFinal(in);
        } catch (GeneralSecurityException e) {
            throw new IllegalArgumentException("could not decrypt", e);
        }
    }

    static byte[] pbkdf2(String secret, byte[] salt, int iterations) {
        try {
            PBEKeySpec spec = new PBEKeySpec(secret.toCharArray(), salt, iterations, KEY_BYTES * 8);
            return SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).getEncoded();
        } catch (GeneralSecurityException e) {
            throw new IllegalStateException(e);
        }
    }

    // ------------------------------------------------------------------ envelopes

    public static Sealed seal(byte[] key, byte[] plaintext) {
        return seal(key, plaintext, null);
    }

    public static Sealed seal(byte[] key, byte[] plaintext, Integer gen) {
        byte[] iv = random(IV_BYTES);
        return new Sealed(VERSION, gen, b64(iv), b64(gcm(Cipher.ENCRYPT_MODE, key, iv, plaintext)));
    }

    public static byte[] open(byte[] key, Sealed s) {
        return gcm(Cipher.DECRYPT_MODE, key, unb64(s.iv()), unb64(s.ct()));
    }

    /** Wraps a 32-byte {@code secret} for the holder of {@code recipientSpki}. */
    public static KeyWrap wrap(byte[] secret, String recipientSpki) {
        ECPublicKey recipient = publicKey(recipientSpki);
        KeyPair eph = newKeyPair();
        byte[] salt = random(SALT_BYTES);
        byte[] kek = hkdf(ecdh(eph.getPrivate(), recipient), salt, utf8(WRAP_INFO), KEY_BYTES);
        byte[] iv = random(IV_BYTES);
        return new KeyWrap(keyId(recipientSpki), spki(eph.getPublic()), b64(salt), b64(iv),
                b64(gcm(Cipher.ENCRYPT_MODE, kek, iv, secret)));
    }

    public static byte[] unwrap(KeyWrap w, PrivateKey recipient) {
        byte[] kek = hkdf(ecdh(recipient, publicKey(w.epk())), unb64(w.salt()), utf8(WRAP_INFO), KEY_BYTES);
        return gcm(Cipher.DECRYPT_MODE, kek, unb64(w.iv()), unb64(w.ct()));
    }

    public static PasswordWrap passwordWrap(byte[] secret, String password) {
        return passwordWrap(secret, password, random(SALT_BYTES));
    }

    /**
     * With a caller-chosen salt. The demo seed uses one fixed salt for every demo account (they all
     * share the public demo password), so the 600,000-iteration derivation runs once per JVM.
     */
    public static PasswordWrap passwordWrap(byte[] secret, String password, byte[] salt) {
        byte[] kek = derive(password, salt, PBKDF2_ITERATIONS);
        byte[] iv = random(IV_BYTES);
        return new PasswordWrap(VERSION, KDF, PBKDF2_ITERATIONS, b64(salt), b64(iv), b64(gcm(Cipher.ENCRYPT_MODE, kek, iv, secret)));
    }

    public static byte[] passwordUnwrap(PasswordWrap w, String password) {
        byte[] kek = derive(password, unb64(w.salt()), w.iter());
        return gcm(Cipher.DECRYPT_MODE, kek, unb64(w.iv()), unb64(w.ct()));
    }

    private static byte[] derive(String password, byte[] salt, int iterations) {
        String cacheKey = HexFormat.of().formatHex(sha256(utf8(password + "\u0000" + b64(salt) + "\u0000" + iterations)));
        return DERIVED.computeIfAbsent(cacheKey, k -> pbkdf2(password, salt, iterations)).clone();
    }

    // ------------------------------------------------------------------ recovery codes

    /** Crockford base32: no I, L, O or U, so a code survives being read aloud or handwritten. */
    public static final String RECOVERY_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

    /**
     * The PBKDF2 input for a recovery code: uppercase, separators dropped, I/L read as 1 and O as 0.
     * Codes are 28 characters (140 bits) shown as 7 groups of 4.
     */
    public static String normalizeRecoveryCode(String code) {
        StringBuilder sb = new StringBuilder();
        for (char c : code.toUpperCase(Locale.ROOT).toCharArray()) {
            char m = switch (c) {
                case 'I', 'L' -> '1';
                case 'O' -> '0';
                default -> c;
            };
            if (RECOVERY_ALPHABET.indexOf(m) >= 0) {
                sb.append(m);
            }
        }
        return sb.toString();
    }

    // ------------------------------------------------------------------ shape checks (server side)

    private static boolean b64Len(String s, int min, int max) {
        try {
            int n = unb64(s).length;
            return n >= min && n <= max;
        } catch (RuntimeException e) {
            return false;
        }
    }

    /** A Sealed envelope whose ciphertext (tag included) is at most {@code maxCt} bytes. */
    public static boolean validSealed(Sealed s, int maxCt) {
        return s != null && Integer.valueOf(VERSION).equals(s.v()) && b64Len(s.iv(), IV_BYTES, IV_BYTES)
                && s.ct() != null && s.ct().length() <= (maxCt / 3 + 2) * 4 && b64Len(s.ct(), TAG_BYTES + 1, maxCt);
    }

    /** A wrap of a 32-byte secret to a recipient key id. */
    public static boolean validWrap(KeyWrap w) {
        return w != null && validKeyId(w.to()) && validPublicKey(w.epk()) && b64Len(w.salt(), SALT_BYTES, SALT_BYTES)
                && b64Len(w.iv(), IV_BYTES, IV_BYTES) && b64Len(w.ct(), KEY_BYTES + TAG_BYTES, KEY_BYTES + TAG_BYTES);
    }

    public static boolean validPasswordWrap(PasswordWrap w) {
        return w != null && Integer.valueOf(VERSION).equals(w.v()) && KDF.equals(w.kdf())
                && w.iter() != null && w.iter() >= PBKDF2_ITERATIONS && w.iter() <= 5_000_000
                && b64Len(w.salt(), SALT_BYTES, SALT_BYTES) && b64Len(w.iv(), IV_BYTES, IV_BYTES)
                && b64Len(w.ct(), KEY_BYTES + TAG_BYTES, KEY_BYTES + TAG_BYTES);
    }

    public static boolean validFileEnvelope(FileEnvelope e) {
        return e != null && Integer.valueOf(VERSION).equals(e.v()) && b64Len(e.iv(), IV_BYTES, IV_BYTES)
                && e.wraps() != null && !e.wraps().isEmpty() && e.wraps().size() <= 8
                && e.wraps().stream().allMatch(E2e::validWrap);
    }
}

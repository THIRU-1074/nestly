package dev.thiru.nestly.core;

import in.jolt.db.DbException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.HexFormat;

/** Random codes, hashing and SQLite constraint detection. */
public final class Codes {
    private static final SecureRandom RANDOM = new SecureRandom();
    // No 0/O/1/I/L: invite codes are read aloud and typed on phones.
    private static final char[] ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789".toCharArray();

    private Codes() {}

    public static String random(int length) {
        char[] out = new char[length];
        for (int i = 0; i < length; i++) {
            out[i] = ALPHABET[RANDOM.nextInt(ALPHABET.length)];
        }
        return new String(out);
    }

    public static String randomHex(int bytes) {
        byte[] b = new byte[bytes];
        RANDOM.nextBytes(b);
        return HexFormat.of().formatHex(b);
    }

    public static String sha256Hex(byte[] data) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(data));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    public static String sha256Hex(String s) {
        return sha256Hex(s.getBytes(StandardCharsets.UTF_8));
    }

    /** True when {@code e} (or a cause) is a SQLite UNIQUE/PRIMARY KEY violation. */
    public static boolean isUniqueViolation(Throwable e) {
        for (Throwable t = e; t != null; t = t.getCause()) {
            String m = t.getMessage();
            if (m != null && (m.contains("UNIQUE constraint failed") || m.contains("PRIMARY KEY"))) {
                return true;
            }
            if (t.getCause() == t) {
                break;
            }
        }
        return false;
    }

    /** Convenience for catch blocks: rethrows {@code e} unless it is a unique violation. */
    public static void rethrowUnlessUnique(DbException e) {
        if (!isUniqueViolation(e)) {
            throw e;
        }
    }
}

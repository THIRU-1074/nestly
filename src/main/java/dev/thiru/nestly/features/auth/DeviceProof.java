package dev.thiru.nestly.features.auth;

import dev.thiru.nestly.core.Codes;
import dev.thiru.nestly.web.ApiError;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.PublicKey;
import java.security.Signature;
import java.security.interfaces.ECPublicKey;
import java.security.spec.X509EncodedKeySpec;
import java.util.Base64;

/**
 * A browser's proof that it holds the device key: an ECDSA P-256 public key (SPKI, base64) and its
 * signature over a server nonce. WebCrypto produces raw r||s (IEEE P1363), which Java verifies with
 * {@code SHA256withECDSAinP1363Format}. Browsers cannot expose a MAC address, so this non-extractable
 * key is the device identity.
 */
public record DeviceProof(String publicKey, String nonce, String signature, String label) {

    /** A verified proof: the key's fingerprint plus what is stored. */
    public record Verified(String fingerprint, String publicKey, String label) {}

    public Verified verify(Challenges challenges) {
        if (publicKey == null || nonce == null || signature == null) {
            throw new ApiError(400, null, "Device proof is incomplete");
        }
        if (!challenges.consume(nonce)) {
            throw new ApiError(400, null, "Sign-in challenge expired, try again");
        }
        byte[] spki;
        byte[] sig;
        try {
            spki = Base64.getDecoder().decode(publicKey);
            sig = Base64.getDecoder().decode(signature);
        } catch (IllegalArgumentException e) {
            throw new ApiError(400, null, "Device proof is not valid base64");
        }
        if (spki.length > 512 || sig.length != 64) {
            throw new ApiError(400, null, "Device proof has the wrong size");
        }
        try {
            PublicKey key = KeyFactory.getInstance("EC").generatePublic(new X509EncodedKeySpec(spki));
            if (!(key instanceof ECPublicKey ec) || ec.getParams().getCurve().getField().getFieldSize() != 256) {
                throw new ApiError(400, null, "Device key must be ECDSA P-256");
            }
            Signature s = Signature.getInstance("SHA256withECDSAinP1363Format");
            s.initVerify(key);
            s.update(nonce.getBytes(StandardCharsets.UTF_8));
            if (!s.verify(sig)) {
                throw new ApiError(401, null, "Device signature did not verify");
            }
        } catch (GeneralSecurityException e) {
            throw new ApiError(400, null, "Device key is not a valid EC public key");
        }
        String cleanLabel = label == null || label.isBlank() ? "Unknown device" : label.strip();
        if (cleanLabel.length() > 80) {
            cleanLabel = cleanLabel.substring(0, 80);
        }
        return new Verified(Codes.sha256Hex(spki), publicKey, cleanLabel);
    }
}

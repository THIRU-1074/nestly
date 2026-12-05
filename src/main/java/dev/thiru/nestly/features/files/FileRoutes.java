package dev.thiru.nestly.features.files;

import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.crypto.E2e;
import dev.thiru.nestly.crypto.E2e.FileEnvelope;
import dev.thiru.nestly.crypto.E2e.KeyWrap;
import dev.thiru.nestly.features.keys.Keys;
import dev.thiru.nestly.web.ApiError;
import dev.thiru.nestly.web.Ctx;
import dev.thiru.nestly.web.Http;
import in.jolt.Part;
import in.jolt.Router;
import in.jolt.db.Sql;
import java.util.List;

/**
 * Uploaded photos, payment proofs and bill files, stored as BLOBs in SQLite: <b>ciphertext only</b>.
 * The browser checks type and size, encrypts {@code [u16 header length][header JSON {type,name}][bytes]}
 * with a random AES-256-GCM key and uploads the ciphertext plus a {@link FileEnvelope} (IV and the
 * content key's wraps to the PG key and the uploader's key). The server cannot sniff magic bytes
 * any more, so it enforces the ciphertext size limit and the envelope shape, including a wrap to the
 * PG key (so the owner and managers can always open it). A file is readable by its uploader and by
 * the PG's owner/manager only; others get 404.
 */
public final class FileRoutes {
    /** Plaintext limit the browser enforces. */
    public static final int MAX_PLAIN_BYTES = 1_000_000;
    /** Ciphertext limit: plaintext + the type header (at most 1 KB) + the GCM tag. */
    public static final int MAX_BYTES = MAX_PLAIN_BYTES + 1_024 + E2e.TAG_BYTES;
    public static final String SEALED_TYPE = "application/vnd.nestly.sealed";

    /** Mirrors FileRef in types.ts. */
    public record FileRef(long id, String contentType, int size, boolean encrypted) {}

    /** Mirrors SealedFile in types.ts: the ciphertext (base64) and its envelope. */
    public record SealedFile(long id, int size, FileEnvelope envelope, String data) {}

    private final Deps deps;
    private final Keys keys;

    public FileRoutes(Deps deps, Keys keys) {
        this.deps = deps;
        this.keys = keys;
    }

    /**
     * Checks that {@code fileId} exists in the caller's PG and was uploaded by the caller. Feature
     * code calls this before referencing a file (complaint photo, rent proof).
     */
    public static void requireOwned(Sql sql, Ctx ctx, long fileId) {
        boolean ok = sql.queryOne(
                        "SELECT 1 FROM files WHERE id = ? AND pg_id = ? AND uploaded_by = ?",
                        rs -> true, fileId, ctx.pgId(), ctx.memberId())
                .orElse(false);
        if (!ok) {
            throw new ApiError(422, null, "Validation failed", java.util.Map.of("file", "upload the file first"));
        }
    }

    public void register(Router r) {
        r.post("/files", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            List<Part> parts = req.parts();
            Part file = parts.stream().filter(p -> "file".equals(p.name())).findFirst()
                    .orElseThrow(() -> ApiError.badRequest("Send the file in a multipart field named 'file'"));
            Part env = parts.stream().filter(p -> "envelope".equals(p.name())).findFirst()
                    .orElseThrow(() -> new ApiError(415, null, "Files must be encrypted in the browser (missing 'envelope')"));
            byte[] data = file.bytes();
            if (data.length <= E2e.TAG_BYTES) {
                throw ApiError.badRequest("The file is empty");
            }
            if (data.length > MAX_BYTES) {
                throw new ApiError(413, null, "Files must be under 1 MB");
            }
            FileEnvelope envelope;
            try {
                envelope = deps.fromJson(env.text(), FileEnvelope.class);
            } catch (RuntimeException e) {
                envelope = null;
            }
            if (!E2e.validFileEnvelope(envelope)) {
                throw new ApiError(415, null, "Files must be encrypted in the browser (bad envelope)");
            }
            Sql sql = deps.db();
            String pgKeyId = keys.pgKey(sql, ctx.pgId()).map(Keys.PublicKeyRef::keyId)
                    .orElseThrow(() -> ApiError.conflict("INVALID_STATE", "This PG has no encryption key yet"));
            List<String> to = envelope.wraps().stream().map(KeyWrap::to).toList();
            Http.Validation.start()
                    .check(to.contains(pgKeyId), "envelope", "must wrap the file key to the PG key")
                    .validate();
            String json = deps.toJson(envelope);
            long id = sql.insert(
                            "INSERT INTO files (pg_id, uploaded_by, content_type, size, data, created_at, envelope) VALUES (?,?,?,?,?,?,?)",
                            ctx.pgId(), ctx.memberId(), SEALED_TYPE, data.length, data, deps.nowText(), json)
                    .orElseThrow();
            res.status(201).json(new FileRef(id, SEALED_TYPE, data.length, true));
        });

        r.get("/files/:id", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            long id = Http.id(req, "id");
            record Blob(long uploader, String envelope, byte[] data) {}
            Blob b = deps.db().queryOne(
                            "SELECT uploaded_by, envelope, data FROM files WHERE id = ? AND pg_id = ?",
                            rs -> new Blob(rs.getLong(1), rs.getString(2), rs.getBytes(3)), id, ctx.pgId())
                    .orElseThrow(() -> ApiError.notFound("File"));
            if (b.uploader() != ctx.memberId() && !ctx.isPgAdmin()) {
                throw ApiError.notFound("File");
            }
            if (b.envelope() == null) {
                // A plaintext row from before encryption: never served (Render's demo DB is fresh anyway).
                throw ApiError.notFound("File");
            }
            res.header("Cache-Control", "private, no-store")
                    .json(new SealedFile(id, b.data().length, deps.fromJson(b.envelope(), FileEnvelope.class), E2e.b64(b.data())));
        });
    }
}

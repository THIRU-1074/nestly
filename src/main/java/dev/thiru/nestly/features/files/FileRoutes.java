package dev.thiru.nestly.features.files;

import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.web.ApiError;
import dev.thiru.nestly.web.Ctx;
import dev.thiru.nestly.web.Http;
import in.jolt.Part;
import in.jolt.Router;
import in.jolt.db.Sql;
import java.util.List;

/**
 * Uploaded photos and payment proofs, stored as BLOBs in SQLite (one-node app; the UI downsizes
 * images first). The type is decided from magic bytes, never from the client's Content-Type.
 * A file is readable by its uploader and by the PG's owner/manager only.
 */
public final class FileRoutes {
    public static final int MAX_BYTES = 1_000_000;

    public record FileRef(long id, String contentType, int size) {}

    private final Deps deps;

    public FileRoutes(Deps deps) {
        this.deps = deps;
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

    static String sniff(byte[] b) {
        if (b.length >= 3 && (b[0] & 0xFF) == 0xFF && (b[1] & 0xFF) == 0xD8 && (b[2] & 0xFF) == 0xFF) {
            return "image/jpeg";
        }
        if (b.length >= 8 && (b[0] & 0xFF) == 0x89 && b[1] == 'P' && b[2] == 'N' && b[3] == 'G') {
            return "image/png";
        }
        if (b.length >= 12 && b[0] == 'R' && b[1] == 'I' && b[2] == 'F' && b[3] == 'F'
                && b[8] == 'W' && b[9] == 'E' && b[10] == 'B' && b[11] == 'P') {
            return "image/webp";
        }
        if (b.length >= 5 && b[0] == '%' && b[1] == 'P' && b[2] == 'D' && b[3] == 'F' && b[4] == '-') {
            return "application/pdf";
        }
        return null;
    }

    public void register(Router r) {
        r.post("/files", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            List<Part> parts = req.parts();
            Part file = parts.stream().filter(p -> "file".equals(p.name())).findFirst()
                    .orElseThrow(() -> ApiError.badRequest("Send the file in a multipart field named 'file'"));
            byte[] data = file.bytes();
            if (data.length == 0) {
                throw ApiError.badRequest("The file is empty");
            }
            if (data.length > MAX_BYTES) {
                throw new ApiError(413, null, "Files must be under 1 MB");
            }
            String type = sniff(data);
            if (type == null) {
                throw new ApiError(415, null, "Only JPEG, PNG, WebP images or PDF files are accepted");
            }
            long id = deps.db().insert(
                            "INSERT INTO files (pg_id, uploaded_by, content_type, size, data, created_at) VALUES (?,?,?,?,?,?)",
                            ctx.pgId(), ctx.memberId(), type, data.length, data, deps.nowText())
                    .orElseThrow();
            res.status(201).json(new FileRef(id, type, data.length));
        });

        r.get("/files/:id", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            long id = Http.id(req, "id");
            record Blob(long uploader, String type, byte[] data) {}
            Blob b = deps.db().queryOne(
                            "SELECT uploaded_by, content_type, data FROM files WHERE id = ? AND pg_id = ?",
                            rs -> new Blob(rs.getLong(1), rs.getString(2), rs.getBytes(3)), id, ctx.pgId())
                    .orElseThrow(() -> ApiError.notFound("File"));
            if (b.uploader() != ctx.memberId() && !ctx.isPgAdmin()) {
                throw ApiError.notFound("File");
            }
            res.header("Content-Type", b.type())
                    .header("Cache-Control", "private, max-age=3600")
                    .header("Content-Disposition", "inline")
                    .send(b.data());
        });
    }
}

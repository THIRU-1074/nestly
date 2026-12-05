package dev.thiru.nestly.features.complaints;

import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.core.MemberPublic;
import dev.thiru.nestly.features.files.FileRoutes;
import dev.thiru.nestly.web.ApiError;
import dev.thiru.nestly.web.Ctx;
import dev.thiru.nestly.web.Http;
import in.jolt.Router;
import in.jolt.db.Sql;
import in.jolt.db.TxMode;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * /api/complaints. Residents (and other non-admins) see the complaints they raised, plus any
 * assigned to them; owners/managers see all of the PG. Status rules:
 * admins OPEN->IN_PROGRESS->RESOLVED and any->CLOSED; the raiser RESOLVED->CLOSED (confirm) or
 * RESOLVED->OPEN (reopen, within 3 days of resolvedAt). Every status change adds a comment.
 */
public final class ComplaintRoutes {
    static final List<String> CATEGORIES =
            List.of("PLUMBING", "ELECTRICAL", "FOOD", "CLEANING", "WIFI", "FURNITURE", "SECURITY", "OTHER");
    static final List<String> PRIORITIES = List.of("LOW", "MEDIUM", "HIGH");
    static final List<String> STATUSES = List.of("OPEN", "IN_PROGRESS", "RESOLVED", "CLOSED");
    static final Duration REOPEN_WINDOW = Duration.ofDays(3);

    /** Mirrors Complaint in types.ts. */
    public record Complaint(
            long id, String category, String title, String description, String priority, String status,
            MemberPublic raisedBy, MemberPublic assignee, Long photoFileId, String createdAt, String updatedAt,
            String resolvedAt, int commentCount) {}

    /** Mirrors ComplaintComment in types.ts. */
    public record ComplaintComment(long id, MemberPublic author, String body, String createdAt, String statusChange) {}

    /** Mirrors ComplaintDetail in types.ts (Complaint fields plus comments). */
    public record ComplaintDetail(
            long id, String category, String title, String description, String priority, String status,
            MemberPublic raisedBy, MemberPublic assignee, Long photoFileId, String createdAt, String updatedAt,
            String resolvedAt, int commentCount, List<ComplaintComment> comments) {}

    public record CreateReq(String category, String title, String description, String priority, Long photoFileId) {}

    public record CommentReq(String body) {}

    public record StatusReq(String status, String note) {}

    public record AssignReq(Long memberId) {}

    private record Row(
            long id, long raisedBy, Long assigneeId, String category, String title, String description,
            String priority, String status, Long photoFileId, String createdAt, String updatedAt,
            String resolvedAt, int commentCount) {}

    private static final String SELECT =
            "SELECT c.id, c.raised_by, c.assignee_id, c.category, c.title, c.description, c.priority, c.status,"
                    + " c.photo_file_id, c.created_at, c.updated_at, c.resolved_at,"
                    + " (SELECT COUNT(*) FROM complaint_comments cc WHERE cc.complaint_id = c.id) AS comments"
                    + " FROM complaints c";

    private static Row row(ResultSet rs) throws SQLException {
        return new Row(
                rs.getLong(1), rs.getLong(2), nullableLong(rs, 3), rs.getString(4), rs.getString(5), rs.getString(6),
                rs.getString(7), rs.getString(8), nullableLong(rs, 9), rs.getString(10), rs.getString(11),
                rs.getString(12), rs.getInt(13));
    }

    static Long nullableLong(ResultSet rs, int col) throws SQLException {
        long v = rs.getLong(col);
        return rs.wasNull() ? null : v;
    }

    private final Deps deps;

    public ComplaintRoutes(Deps deps) {
        this.deps = deps;
    }

    private Complaint view(Row r, Map<Long, MemberPublic> members) {
        return new Complaint(
                r.id(), r.category(), r.title(), r.description(), r.priority(), r.status(),
                members.get(r.raisedBy()), r.assigneeId() == null ? null : members.get(r.assigneeId()),
                r.photoFileId(), r.createdAt(), r.updatedAt(), r.resolvedAt(), r.commentCount());
    }

    /** Loads a complaint the caller may see; 404 otherwise (also for other PGs). */
    private Row load(Sql sql, Ctx ctx, long id) {
        Row r = sql.queryOne(SELECT + " WHERE c.id = ? AND c.pg_id = ?", ComplaintRoutes::row, id, ctx.pgId())
                .orElseThrow(() -> ApiError.notFound("Complaint"));
        boolean visible = ctx.isPgAdmin()
                || r.raisedBy() == ctx.memberId()
                || (r.assigneeId() != null && r.assigneeId() == ctx.memberId());
        if (!visible) {
            throw ApiError.notFound("Complaint");
        }
        return r;
    }

    private Complaint complaint(Sql sql, Ctx ctx, long id) {
        return view(load(sql, ctx, id), deps.members().all(sql, ctx.pgId()));
    }

    private ComplaintDetail detail(Sql sql, Ctx ctx, long id) {
        Map<Long, MemberPublic> members = deps.members().all(sql, ctx.pgId());
        Complaint c = view(load(sql, ctx, id), members);
        List<ComplaintComment> comments = sql.query(
                "SELECT id, author_id, body, created_at, status_change FROM complaint_comments"
                        + " WHERE complaint_id = ? AND pg_id = ? ORDER BY id",
                rs -> new ComplaintComment(rs.getLong(1), members.get(rs.getLong(2)), rs.getString(3), rs.getString(4), rs.getString(5)),
                id, ctx.pgId());
        return new ComplaintDetail(
                c.id(), c.category(), c.title(), c.description(), c.priority(), c.status(), c.raisedBy(), c.assignee(),
                c.photoFileId(), c.createdAt(), c.updatedAt(), c.resolvedAt(), comments.size(), comments);
    }

    /** Whether {@code ctx} may move a complaint from {@code cur} to {@code next}. */
    boolean allowed(Ctx ctx, Row r, String next) {
        String cur = r.status();
        if (ctx.isPgAdmin()) {
            boolean ok = (cur.equals("OPEN") && next.equals("IN_PROGRESS"))
                    || (cur.equals("IN_PROGRESS") && next.equals("RESOLVED"))
                    || (next.equals("CLOSED") && !cur.equals("CLOSED"));
            if (ok) {
                return true;
            }
        }
        if (r.raisedBy() == ctx.memberId() && cur.equals("RESOLVED")) {
            if (next.equals("CLOSED")) {
                return true;
            }
            if (next.equals("OPEN") && r.resolvedAt() != null) {
                Instant resolved = Instant.parse(r.resolvedAt());
                return !deps.now().isAfter(resolved.plus(REOPEN_WINDOW));
            }
        }
        return false;
    }

    private static String defaultNote(String status) {
        return switch (status) {
            case "IN_PROGRESS" -> "Work started on this complaint";
            case "RESOLVED" -> "Marked as resolved";
            case "CLOSED" -> "Complaint closed";
            default -> "Complaint reopened";
        };
    }

    public void register(Router r) {
        r.get("/complaints", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            String status = req.query("status");
            String category = req.query("category");
            boolean hasStatus = status != null && !status.isBlank();
            boolean hasCategory = category != null && !category.isBlank();
            Http.Validation.start()
                    .check(!hasStatus || STATUSES.contains(status), "status", "is not a complaint status")
                    .check(!hasCategory || CATEGORIES.contains(category), "category", "is not a complaint category")
                    .validate();
            StringBuilder where = new StringBuilder(" WHERE c.pg_id = ?");
            List<Object> args = new ArrayList<>(List.of(ctx.pgId()));
            if (!ctx.isPgAdmin()) {
                where.append(" AND (c.raised_by = ? OR c.assignee_id = ?)");
                args.add(ctx.memberId());
                args.add(ctx.memberId());
            }
            if (hasStatus) {
                where.append(" AND c.status = ?");
                args.add(status);
            }
            if (hasCategory) {
                where.append(" AND c.category = ?");
                args.add(category);
            }
            Sql sql = deps.db();
            Map<Long, MemberPublic> members = deps.members().all(sql, ctx.pgId());
            List<Complaint> out = sql.query(SELECT + where + " ORDER BY c.id DESC LIMIT 500", ComplaintRoutes::row, args.toArray())
                    .stream().map(row -> view(row, members)).toList();
            res.json(out);
        });

        r.post("/complaints", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            CreateReq in = Http.body(req, CreateReq.class);
            String priority = in.priority() == null ? "MEDIUM" : in.priority();
            Http.Validation.start()
                    .check(in.category() != null && CATEGORIES.contains(in.category()), "category", "is not a complaint category")
                    .notBlank("title", in.title())
                    .maxLen("title", Http.trim(in.title()), 120)
                    .maxLen("description", Http.trim(in.description()), 2000)
                    .check(PRIORITIES.contains(priority), "priority", "must be LOW, MEDIUM or HIGH")
                    .validate();
            Complaint out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                if (in.photoFileId() != null) {
                    FileRoutes.requireOwned(sql, ctx, in.photoFileId());
                }
                String now = deps.nowText();
                long id = sql.insert(
                                "INSERT INTO complaints (pg_id, raised_by, category, title, description, priority, status, photo_file_id, created_at, updated_at)"
                                        + " VALUES (?,?,?,?,?,?,'OPEN',?,?,?)",
                                ctx.pgId(), ctx.memberId(), in.category(), Http.trim(in.title()), Http.trim(in.description()),
                                priority, in.photoFileId(), now, now)
                        .orElseThrow();
                return complaint(sql, ctx, id);
            });
            res.status(201).json(out);
        });

        r.get("/complaints/:id", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            long id = Http.id(req, "id");
            res.json(detail(deps.db(), ctx, id));
        });

        r.post("/complaints/:id/comments", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            long id = Http.id(req, "id");
            CommentReq in = Http.body(req, CommentReq.class);
            Http.Validation.start().notBlank("body", in.body()).maxLen("body", Http.trim(in.body()), 1000).validate();
            ComplaintComment out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                Row c = load(sql, ctx, id);
                if (!ctx.isPgAdmin() && c.raisedBy() != ctx.memberId()) {
                    throw ApiError.forbidden("Only the person who raised it and the PG admins can comment");
                }
                String now = deps.nowText();
                long cid = sql.insert(
                                "INSERT INTO complaint_comments (pg_id, complaint_id, author_id, body, created_at) VALUES (?,?,?,?,?)",
                                ctx.pgId(), id, ctx.memberId(), Http.trim(in.body()), now)
                        .orElseThrow();
                sql.update("UPDATE complaints SET updated_at = ? WHERE id = ? AND pg_id = ?", now, id, ctx.pgId());
                MemberPublic author = deps.members().find(sql, ctx.pgId(), ctx.memberId()).orElseThrow();
                return new ComplaintComment(cid, author, Http.trim(in.body()), now, null);
            });
            res.json(out);
        });

        r.post("/complaints/:id/status", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            long id = Http.id(req, "id");
            StatusReq in = Http.body(req, StatusReq.class);
            Http.Validation.start()
                    .check(in.status() != null && STATUSES.contains(in.status()), "status", "is not a complaint status")
                    .maxLen("note", Http.trim(in.note()), 1000)
                    .validate();
            ComplaintDetail out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                Row c = load(sql, ctx, id);
                if (!ctx.isPgAdmin() && c.raisedBy() != ctx.memberId()) {
                    throw ApiError.forbidden("Only the person who raised it and the PG admins can change the status");
                }
                if (!allowed(ctx, c, in.status())) {
                    throw ApiError.conflict("INVALID_STATE",
                            "A complaint cannot move from " + c.status() + " to " + in.status() + " by you now");
                }
                String now = deps.nowText();
                String resolvedAt = switch (in.status()) {
                    case "RESOLVED" -> now;
                    case "OPEN" -> null;
                    default -> c.resolvedAt();
                };
                sql.update("UPDATE complaints SET status = ?, updated_at = ?, resolved_at = ? WHERE id = ? AND pg_id = ?",
                        in.status(), now, resolvedAt, id, ctx.pgId());
                String note = Http.trim(in.note());
                sql.update(
                        "INSERT INTO complaint_comments (pg_id, complaint_id, author_id, body, status_change, created_at) VALUES (?,?,?,?,?,?)",
                        ctx.pgId(), id, ctx.memberId(), note.isEmpty() ? defaultNote(in.status()) : note, in.status(), now);
                if (ctx.isPgAdmin()) {
                    deps.audit().log(sql, ctx.pgId(), ctx.memberId(), "COMPLAINT_STATUS",
                            "complaint " + id + ": " + c.status() + " -> " + in.status());
                }
                return detail(sql, ctx, id);
            });
            res.json(out);
        });

        r.post("/complaints/:id/assign", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            long id = Http.id(req, "id");
            AssignReq in = Http.body(req, AssignReq.class);
            Http.Validation.start().check(in.memberId() != null, "memberId", "is required").validate();
            Complaint out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                load(sql, ctx, id);
                record M(String role, String status) {}
                M m = sql.queryOne("SELECT role, status FROM members WHERE id = ? AND pg_id = ?",
                                rs -> new M(rs.getString(1), rs.getString(2)), in.memberId(), ctx.pgId())
                        .orElseThrow(() -> ApiError.notFound("Member"));
                boolean staff = List.of("PG_OWNER", "PG_MANAGER", "KITCHEN_STAFF").contains(m.role());
                Http.Validation.start()
                        .check(staff, "memberId", "must be an owner, manager or kitchen staff member")
                        .check(m.status().equals("ACTIVE"), "memberId", "must be an active member")
                        .validate();
                sql.update("UPDATE complaints SET assignee_id = ?, updated_at = ? WHERE id = ? AND pg_id = ?",
                        in.memberId(), deps.nowText(), id, ctx.pgId());
                deps.audit().log(sql, ctx.pgId(), ctx.memberId(), "COMPLAINT_ASSIGNED", "complaint " + id + " -> member " + in.memberId());
                return complaint(sql, ctx, id);
            });
            res.json(out);
        });
    }
}

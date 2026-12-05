package dev.thiru.nestly.features.chat;

import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.core.MemberPublic;
import dev.thiru.nestly.web.ApiError;
import dev.thiru.nestly.web.Ctx;
import in.jolt.db.Sql;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/**
 * Chat channels and messages. GENERAL and ANNOUNCEMENTS exist once per PG and every active member
 * belongs to them implicitly; DMs are channels with exactly two {@code chat_members} rows. A
 * channel the caller cannot see (another PG's, or someone else's DM) is "not found".
 */
public final class Chat {

    /** Mirrors ChatMessage in types.ts. */
    public record ChatMessage(long id, long channelId, MemberPublic author, String body, String createdAt) {}

    /** Mirrors ChatChannel in types.ts. */
    public record ChatChannel(long id, String kind, String name, MemberPublic other, ChatMessage lastMessage, int unread) {}

    /** A chat_channels row. */
    public record Channel(long id, String kind, String dmKey) {
        boolean isDm() {
            return "DM".equals(kind);
        }

        /** For a DM, the participant that is not {@code memberId}. */
        long otherThan(long memberId) {
            String[] ids = dmKey.split(":");
            long a = Long.parseLong(ids[0]);
            long b = Long.parseLong(ids[1]);
            return a == memberId ? b : a;
        }
    }

    private static final String MESSAGE_SELECT =
            "SELECT id, channel_id, author_id, body, created_at FROM chat_messages";

    private final Deps deps;

    public Chat(Deps deps) {
        this.deps = deps;
    }

    public static String dmKey(long a, long b) {
        return Math.min(a, b) + ":" + Math.max(a, b);
    }

    /** The channel if the caller may read it, else 404. */
    public Channel access(Sql sql, Ctx ctx, long channelId) {
        Channel c = sql.queryOne(
                        "SELECT id, kind, dm_key FROM chat_channels WHERE pg_id = ? AND id = ?",
                        rs -> new Channel(rs.getLong(1), rs.getString(2), rs.getString(3)),
                        ctx.pgId(), channelId)
                .orElseThrow(() -> ApiError.notFound("Channel"));
        if (c.isDm()) {
            boolean member = sql.queryOne(
                            "SELECT 1 FROM chat_members WHERE channel_id = ? AND member_id = ?",
                            rs -> rs.getInt(1), c.id(), ctx.memberId())
                    .isPresent();
            if (!member) {
                throw ApiError.notFound("Channel");
            }
        }
        return c;
    }

    public Optional<Channel> shared(Sql sql, long pgId, String kind) {
        return sql.queryOne(
                "SELECT id, kind, dm_key FROM chat_channels WHERE pg_id = ? AND kind = ? ORDER BY id LIMIT 1",
                rs -> new Channel(rs.getLong(1), rs.getString(2), rs.getString(3)),
                pgId, kind);
    }

    /** GENERAL, ANNOUNCEMENTS, then the caller's DMs by latest activity. */
    public List<ChatChannel> channels(Sql sql, Ctx ctx) {
        Map<Long, MemberPublic> members = deps.members().all(sql, ctx.pgId());
        List<ChatChannel> out = new ArrayList<>();
        shared(sql, ctx.pgId(), "GENERAL").ifPresent(c -> out.add(view(sql, ctx, c, members)));
        shared(sql, ctx.pgId(), "ANNOUNCEMENTS").ifPresent(c -> out.add(view(sql, ctx, c, members)));
        List<Channel> dms = sql.query(
                "SELECT c.id, c.kind, c.dm_key FROM chat_channels c"
                        + " JOIN chat_members cm ON cm.channel_id = c.id AND cm.member_id = ?"
                        + " WHERE c.pg_id = ? AND c.kind = 'DM'"
                        + " ORDER BY COALESCE((SELECT MAX(m.created_at) FROM chat_messages m WHERE m.channel_id = c.id),"
                        + " c.created_at) DESC, c.id DESC",
                rs -> new Channel(rs.getLong(1), rs.getString(2), rs.getString(3)),
                ctx.memberId(), ctx.pgId());
        for (Channel c : dms) {
            out.add(view(sql, ctx, c, members));
        }
        return out;
    }

    public ChatChannel view(Sql sql, Ctx ctx, Channel c, Map<Long, MemberPublic> members) {
        MemberPublic other = c.isDm() ? members.get(c.otherThan(ctx.memberId())) : null;
        String name = switch (c.kind()) {
            case "GENERAL" -> "general";
            case "ANNOUNCEMENTS" -> "announcements";
            default -> other == null ? "Direct message" : other.displayName();
        };
        ChatMessage last = sql.queryOne(
                        MESSAGE_SELECT + " WHERE pg_id = ? AND channel_id = ? ORDER BY id DESC LIMIT 1",
                        rs -> new ChatMessage(rs.getLong(1), rs.getLong(2), members.get(rs.getLong(3)),
                                rs.getString(4), rs.getString(5)),
                        ctx.pgId(), c.id())
                .orElse(null);
        int unread = sql.queryOne(
                        "SELECT COUNT(*) FROM chat_messages WHERE channel_id = ? AND author_id <> ? AND id >"
                                + " COALESCE((SELECT last_read_id FROM chat_members WHERE channel_id = ? AND member_id = ?), 0)",
                        rs -> rs.getInt(1), c.id(), ctx.memberId(), c.id(), ctx.memberId())
                .orElse(0);
        return new ChatChannel(c.id(), c.kind(), name, other, last, unread);
    }

    /** Messages before {@code beforeId} (or the latest), oldest first. */
    public List<ChatMessage> messages(Sql sql, Ctx ctx, Channel c, Long beforeId, int limit) {
        Map<Long, MemberPublic> members = deps.members().all(sql, ctx.pgId());
        String where = " WHERE pg_id = ? AND channel_id = ?" + (beforeId == null ? "" : " AND id < ?");
        Object[] args = beforeId == null
                ? new Object[] {ctx.pgId(), c.id(), limit}
                : new Object[] {ctx.pgId(), c.id(), beforeId, limit};
        List<ChatMessage> newestFirst = sql.query(
                MESSAGE_SELECT + where + " ORDER BY id DESC LIMIT ?",
                rs -> new ChatMessage(rs.getLong(1), rs.getLong(2), members.get(rs.getLong(3)), rs.getString(4),
                        rs.getString(5)),
                args);
        List<ChatMessage> out = new ArrayList<>(newestFirst);
        java.util.Collections.reverse(out);
        return out;
    }

    public ChatMessage message(Sql sql, long pgId, long id) {
        record Row(long id, long channelId, long authorId, String body, String createdAt) {}
        Row r = sql.queryOne(
                        MESSAGE_SELECT + " WHERE pg_id = ? AND id = ?",
                        rs -> new Row(rs.getLong(1), rs.getLong(2), rs.getLong(3), rs.getString(4), rs.getString(5)),
                        pgId, id)
                .orElseThrow(() -> ApiError.notFound("Message"));
        return new ChatMessage(r.id(), r.channelId(), deps.members().orNull(sql, pgId, r.authorId()), r.body(), r.createdAt());
    }

    /** Who should get a live event for a new message in {@code c}. */
    public List<Long> recipients(Sql sql, long pgId, Channel c) {
        if (c.isDm()) {
            return sql.query("SELECT member_id FROM chat_members WHERE channel_id = ?", rs -> rs.getLong(1), c.id());
        }
        return sql.query("SELECT id FROM members WHERE pg_id = ? AND status = 'ACTIVE'", rs -> rs.getLong(1), pgId);
    }

    /** Marks {@code c} read up to its latest message, creating the membership row lazily. */
    public void markRead(Sql sql, long memberId, Channel c) {
        long latest = sql.queryOne("SELECT COALESCE(MAX(id), 0) FROM chat_messages WHERE channel_id = ?",
                        rs -> rs.getLong(1), c.id())
                .orElse(0L);
        sql.update(
                "INSERT INTO chat_members (channel_id, member_id, last_read_id) VALUES (?,?,?)"
                        + " ON CONFLICT (channel_id, member_id) DO UPDATE SET last_read_id = MAX(last_read_id, excluded.last_read_id)",
                c.id(), memberId, latest);
    }
}

package dev.thiru.nestly.features.chat;

import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.core.MemberPublic;
import dev.thiru.nestly.crypto.E2e.KeyWrap;
import dev.thiru.nestly.features.keys.Keys;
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

    /**
     * Mirrors ChatMessage in types.ts. In a DM {@code encrypted} is true and {@code body} is the JSON
     * text of a Sealed envelope {v,k,iv,ct} under the channel key of generation k; #general and
     * #announcements stay plaintext.
     */
    public record ChatMessage(long id, long channelId, MemberPublic author, String body, String createdAt, boolean encrypted) {}

    /** Mirrors ChatChannel in types.ts. {@code keys} is set for DMs only. */
    public record ChatChannel(long id, String kind, String name, MemberPublic other, ChatMessage lastMessage, int unread, DmKeys keys) {}

    /** One channel-key generation wrapped to the caller's current key. */
    public record DmKeyWrap(int gen, KeyWrap wrap) {}

    /**
     * Mirrors DmKeys in types.ts: the caller's usable channel-key wraps, the newest generation, the
     * other participant's current public key and the generations they can open with it.
     */
    public record DmKeys(List<DmKeyWrap> mine, int latestGen, Keys.PublicKeyRef peerKey, List<Integer> peerGens) {}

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
    private final Keys keys;

    public Chat(Deps deps, Keys keys) {
        this.deps = deps;
        this.keys = keys;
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
                                rs.getString(4), rs.getString(5), c.isDm()),
                        ctx.pgId(), c.id())
                .orElse(null);
        int unread = sql.queryOne(
                        "SELECT COUNT(*) FROM chat_messages WHERE channel_id = ? AND author_id <> ? AND id >"
                                + " COALESCE((SELECT last_read_id FROM chat_members WHERE channel_id = ? AND member_id = ?), 0)",
                        rs -> rs.getInt(1), c.id(), ctx.memberId(), c.id(), ctx.memberId())
                .orElse(0);
        return new ChatChannel(c.id(), c.kind(), name, other, last, unread,
                c.isDm() ? dmKeys(sql, ctx.pgId(), c, ctx.memberId()) : null);
    }

    /** Key info of a DM for {@code memberId} (see {@link DmKeys}). */
    public DmKeys dmKeys(Sql sql, long pgId, Channel c, long memberId) {
        long peer = c.otherThan(memberId);
        Keys.PublicKeyRef peerKey = keys.memberPublicKey(sql, pgId, peer).orElse(null);
        List<DmKeyWrap> mine = sql.query(
                "SELECT d.gen, d.wrap FROM chat_dm_keys d JOIN member_keys k ON k.member_id = d.member_id AND k.key_id = d.member_key_id"
                        + " WHERE d.channel_id = ? AND d.member_id = ? ORDER BY d.gen",
                rs -> new DmKeyWrap(rs.getInt(1), deps.fromJson(rs.getString(2), KeyWrap.class)), c.id(), memberId);
        List<Integer> peerGens = sql.query(
                "SELECT d.gen FROM chat_dm_keys d JOIN member_keys k ON k.member_id = d.member_id AND k.key_id = d.member_key_id"
                        + " WHERE d.channel_id = ? AND d.member_id = ? ORDER BY d.gen",
                rs -> rs.getInt(1), c.id(), peer);
        return new DmKeys(mine, latestGen(sql, c.id()), peerKey, peerGens);
    }

    public int latestGen(Sql sql, long channelId) {
        return sql.queryOne("SELECT COALESCE(MAX(gen), 0) FROM chat_dm_keys WHERE channel_id = ?", rs -> rs.getInt(1), channelId)
                .orElse(0);
    }

    /** Upserts a participant's wrap of channel-key generation {@code gen}. */
    public void putDmKey(Sql sql, long channelId, int gen, long memberId, String memberKeyId, KeyWrap wrap) {
        sql.update(
                "INSERT INTO chat_dm_keys (channel_id, gen, member_id, member_key_id, wrap, created_at) VALUES (?,?,?,?,?,?)"
                        + " ON CONFLICT (channel_id, gen, member_id) DO UPDATE SET member_key_id = excluded.member_key_id,"
                        + " wrap = excluded.wrap, created_at = excluded.created_at",
                channelId, gen, memberId, memberKeyId, deps.toJson(wrap), deps.nowText());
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
                        rs.getString(5), c.isDm()),
                args);
        List<ChatMessage> out = new ArrayList<>(newestFirst);
        java.util.Collections.reverse(out);
        return out;
    }

    public ChatMessage message(Sql sql, long pgId, long id) {
        record Row(long id, long channelId, long authorId, String body, String createdAt, boolean dm) {}
        Row r = sql.queryOne(
                        "SELECT m.id, m.channel_id, m.author_id, m.body, m.created_at, c.kind = 'DM' FROM chat_messages m"
                                + " JOIN chat_channels c ON c.id = m.channel_id WHERE m.pg_id = ? AND m.id = ?",
                        rs -> new Row(rs.getLong(1), rs.getLong(2), rs.getLong(3), rs.getString(4), rs.getString(5), rs.getBoolean(6)),
                        pgId, id)
                .orElseThrow(() -> ApiError.notFound("Message"));
        return new ChatMessage(r.id(), r.channelId(), deps.members().orNull(sql, pgId, r.authorId()), r.body(), r.createdAt(), r.dm());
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

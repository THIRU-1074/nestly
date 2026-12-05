package dev.thiru.nestly.features.chat;

import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.crypto.E2e;
import dev.thiru.nestly.crypto.E2e.KeyWrap;
import dev.thiru.nestly.features.keys.Keys;
import dev.thiru.nestly.web.ApiError;
import dev.thiru.nestly.web.Ctx;
import dev.thiru.nestly.web.Http;
import in.jolt.EventStream;
import in.jolt.Hub;
import in.jolt.Request;
import in.jolt.Response;
import in.jolt.Router;
import in.jolt.db.TxMode;
import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/**
 * /api/chat: channels, DMs, messages, read markers and the live stream. The stream route is public
 * in {@link dev.thiru.nestly.web.Gate} because EventSource cannot send a bearer token; it
 * authenticates itself by consuming a one-time {@link StreamTickets ticket} and checking that the
 * member and the ticket's device are still active, then re-checks periodically and is closed at
 * once through {@link ChatStreams} when the member's sessions end. Each member listens on topic
 * {@code m:<memberId>}.
 */
public final class ChatRoutes {
    static final int MAX_BODY = 2000;
    static final int DEFAULT_LIMIT = 50;
    static final int MAX_LIMIT = 100;
    private static final long KEEP_ALIVE_SECONDS = 15;
    /** How often an open stream re-checks that its member and device are still active. */
    static final long RECHECK_SECONDS = 30;

    /** A DM body is a Sealed JSON text; 2000 characters of UTF-8 are at most 8000 bytes plus the tag. */
    static final int MAX_DM_CIPHERTEXT = MAX_BODY * 4 + E2e.TAG_BYTES;
    static final int MAX_DM_BODY = 12_000;

    public record PostReq(String body) {}

    public record DmReq(Long memberId) {}

    public record TicketRes(String ticket) {}

    public record DmWrapReq(Long memberId, String memberKeyId, KeyWrap wrap) {}

    /** A new channel-key generation (wraps for both participants) or re-wraps of an existing one. */
    public record DmKeyReq(Integer gen, List<DmWrapReq> wraps) {}

    private final Deps deps;
    private final Chat chat;
    private final Keys keys;
    private final StreamTickets tickets;
    private final ChatStreams streams;
    private final Hub<String> hub = Hub.create(64, 10_000, 0);

    public ChatRoutes(Deps deps, Chat chat, Keys keys, StreamTickets tickets, ChatStreams streams) {
        this.deps = deps;
        this.chat = chat;
        this.keys = keys;
        this.tickets = tickets;
        this.streams = streams;
    }

    /** The DM body as a Sealed envelope, or null when it is not one. */
    private E2e.Sealed sealedBody(String body) {
        try {
            return deps.fromJson(body, E2e.Sealed.class);
        } catch (RuntimeException e) {
            return null;
        }
    }

    public static String topic(long memberId) {
        return "m:" + memberId;
    }

    public void register(Router r) {
        r.get("/chat/channels", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            res.json(chat.channels(deps.db(), ctx));
        });

        r.post("/chat/dm", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            DmReq in = Http.body(req, DmReq.class);
            Http.Validation.start()
                    .check(in.memberId() != null, "memberId", "is required")
                    .check(in.memberId() == null || in.memberId() != ctx.memberId(), "memberId", "cannot be yourself")
                    .validate();
            Chat.ChatChannel out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                boolean active = sql.queryOne(
                                "SELECT 1 FROM members WHERE pg_id = ? AND id = ? AND status = 'ACTIVE'",
                                rs -> rs.getInt(1), ctx.pgId(), in.memberId())
                        .isPresent();
                if (!active) {
                    throw ApiError.notFound("Member");
                }
                String key = Chat.dmKey(ctx.memberId(), in.memberId());
                Long id = sql.queryOne(
                                "SELECT id FROM chat_channels WHERE pg_id = ? AND kind = 'DM' AND dm_key = ?",
                                rs -> rs.getLong(1), ctx.pgId(), key)
                        .orElse(null);
                if (id == null) {
                    id = sql.insert(
                                    "INSERT INTO chat_channels (pg_id, kind, dm_key, created_at) VALUES (?, 'DM', ?, ?)",
                                    ctx.pgId(), key, deps.nowText())
                            .orElseThrow();
                }
                for (long member : new long[] {ctx.memberId(), in.memberId()}) {
                    sql.update("INSERT OR IGNORE INTO chat_members (channel_id, member_id) VALUES (?,?)", id, member);
                }
                Chat.Channel c = chat.access(sql, ctx, id);
                return chat.view(sql, ctx, c, deps.members().all(sql, ctx.pgId()));
            });
            res.json(out);
        });

        r.get("/chat/channels/:id/messages", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            long id = Http.id(req, "id");
            Long before = longQuery(req, "before");
            Long limitParam = longQuery(req, "limit");
            int limit = limitParam == null ? DEFAULT_LIMIT : (int) Math.max(1, Math.min(MAX_LIMIT, limitParam));
            Chat.Channel c = chat.access(deps.db(), ctx, id);
            res.json(chat.messages(deps.db(), ctx, c, before, limit));
        });

        r.post("/chat/channels/:id/messages", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            long id = Http.id(req, "id");
            PostReq in = Http.body(req, PostReq.class);
            String body = Http.trim(in.body());
            record Posted(Chat.ChatMessage message, List<Long> recipients) {}
            Posted posted = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                Chat.Channel c = chat.access(sql, ctx, id);
                if ("ANNOUNCEMENTS".equals(c.kind()) && !ctx.isPgAdmin()) {
                    throw ApiError.forbidden("Only the owner or a manager can post announcements");
                }
                String stored = body;
                if (c.isDm()) {
                    // DMs are end-to-end encrypted: only a Sealed envelope under an existing channel key is accepted.
                    E2e.Sealed s = body.length() <= MAX_DM_BODY ? sealedBody(body) : null;
                    int latest = chat.latestGen(sql, c.id());
                    Http.Validation.start()
                            .check(s != null && E2e.validSealed(s, MAX_DM_CIPHERTEXT) && s.k() != null && s.k() >= 1 && s.k() <= latest,
                                    "body", "must be encrypted with this chat's key")
                            .validate();
                    stored = deps.toJson(s);
                } else {
                    Http.Validation.start()
                            .notBlank("body", body)
                            .maxLen("body", body, MAX_BODY)
                            .validate();
                }
                long messageId = sql.insert(
                                "INSERT INTO chat_messages (pg_id, channel_id, author_id, body, created_at) VALUES (?,?,?,?,?)",
                                ctx.pgId(), c.id(), ctx.memberId(), stored, deps.nowText())
                        .orElseThrow();
                return new Posted(chat.message(sql, ctx.pgId(), messageId), chat.recipients(sql, ctx.pgId(), c));
            });
            String json = deps.toJson(posted.message());
            for (long member : posted.recipients()) {
                hub.publish(topic(member), json);
            }
            res.status(201).json(posted.message());
        });

        r.post("/chat/channels/:id/keys", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            long id = Http.id(req, "id");
            DmKeyReq in = Http.body(req, DmKeyReq.class);
            Chat.ChatChannel out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                Chat.Channel c = chat.access(sql, ctx, id);
                if (!c.isDm()) {
                    throw ApiError.conflict("INVALID_STATE", "Only direct messages are encrypted");
                }
                int latest = chat.latestGen(sql, c.id());
                List<DmWrapReq> wraps = in.wraps() == null ? List.of() : in.wraps();
                Http.Validation.start()
                        .check(in.gen() != null && in.gen() >= 1, "gen", "is required")
                        .check(!wraps.isEmpty() && wraps.size() <= 2, "wraps", "send one wrap per participant")
                        .validate();
                if (in.gen() > latest + 1) {
                    throw ApiError.conflict("CONFLICT", "Someone else just changed this chat's key; refresh and try again");
                }
                long peer = c.otherThan(ctx.memberId());
                java.util.Set<Long> covered = new java.util.HashSet<>();
                for (DmWrapReq w : wraps) {
                    if (w.memberId() == null || (w.memberId() != ctx.memberId() && w.memberId() != peer)) {
                        throw ApiError.notFound("Member");
                    }
                    Keys.PublicKeyRef k = keys.memberPublicKey(sql, ctx.pgId(), w.memberId())
                            .orElseThrow(() -> ApiError.conflict("INVALID_STATE", "That member has not set up encryption yet"));
                    if (!k.keyId().equals(w.memberKeyId())) {
                        throw ApiError.conflict("CONFLICT", "A key in this chat changed; refresh and try again");
                    }
                    Http.Validation v = Http.Validation.start();
                    Keys.checkWrapTo(v, "wraps", w.wrap(), k.keyId());
                    v.validate();
                    covered.add(w.memberId());
                }
                if (in.gen() == latest + 1 && !covered.containsAll(List.of(ctx.memberId(), peer))) {
                    throw new ApiError(422, null, "Validation failed", Map.of("wraps", "a new chat key must be wrapped for both of you"));
                }
                for (DmWrapReq w : wraps) {
                    chat.putDmKey(sql, c.id(), in.gen(), w.memberId(), w.memberKeyId(), w.wrap());
                }
                return chat.view(sql, ctx, c, deps.members().all(sql, ctx.pgId()));
            });
            res.json(out);
        });

        r.post("/chat/channels/:id/read", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            long id = Http.id(req, "id");
            deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                chat.markRead(sql, ctx.memberId(), chat.access(sql, ctx, id));
                return null;
            });
            res.status(204).send(new byte[0]);
        });

        r.post("/chat/stream-ticket", (req, res) -> {
            Ctx ctx = Ctx.of(req).requireMember();
            res.json(new TicketRes(tickets.issue(ctx.memberId(), ctx.pgId(), ctx.deviceId())));
        });

        // Public in the Gate: authenticated here by the one-time ticket.
        r.get("/chat/stream", (req, res) -> {
            StreamTickets.Ticket t = tickets.consume(req.query("ticket"))
                    .orElseThrow(() -> new ApiError(401, null, "Invalid or expired stream ticket"));
            // Register before checking, so a revocation that lands in between still closes it.
            CountDownLatch gone = new CountDownLatch(1);
            streams.add(t.memberId(), gone);
            try {
                if (!stillValid(t)) {
                    throw new ApiError(401, "ACCOUNT_INACTIVE", "This account or device is no longer active");
                }
                stream(t, gone, res);
            } finally {
                streams.remove(t.memberId(), gone);
            }
        });
    }

    /**
     * The ticket's session still stands: member and PG active, and the device the ticket was issued
     * for is still the member's active device (the same rule {@link dev.thiru.nestly.web.Gate}
     * applies to every REST call).
     */
    private boolean stillValid(StreamTickets.Ticket t) {
        return deps.db().queryOne(
                        "SELECT 1 FROM members m JOIN pgs p ON p.id = m.pg_id"
                                + " JOIN devices d ON d.member_id = m.id AND d.status = 'ACTIVE' AND d.id = ?"
                                + " WHERE m.id = ? AND m.pg_id = ? AND m.status = 'ACTIVE' AND p.status = 'ACTIVE'",
                        rs -> rs.getInt(1), t.deviceId(), t.memberId(), t.pgId())
                .isPresent();
    }

    /**
     * Streams the member's topic as SSE with the event name "message" (Hub.sse sends unnamed
     * events, so the stream is built from res.sse() and hub.subscribe). res.sse() sends
     * Content-Type: text/event-stream, Cache-Control: no-cache and X-Accel-Buffering: no (so proxies
     * do not buffer; ChatTest asserts them). A keep-alive comment goes out every 15 s and
     * the session is re-checked every {@link #RECHECK_SECONDS}; the handler returns when the client
     * leaves, the hub drops a slow client, {@link ChatStreams#closeAll} fires, or the re-check fails.
     */
    private void stream(StreamTickets.Ticket t, CountDownLatch gone, Response res) throws IOException {
        EventStream out = res.sse();
        Object lock = new Object();
        synchronized (lock) {
            out.comment("connected");
        }
        Hub<String>.Subscription sub = hub.subscribe(topic(t.memberId()), null, (id, json) -> {
            try {
                synchronized (lock) {
                    out.event(Long.toString(id), "message", json);
                }
            } catch (IOException | RuntimeException e) {
                gone.countDown();
                throw e;
            }
        });
        long lastCheck = System.nanoTime();
        try {
            while (!gone.await(KEEP_ALIVE_SECONDS, TimeUnit.SECONDS) && sub.isOpen()) {
                if (System.nanoTime() - lastCheck >= TimeUnit.SECONDS.toNanos(RECHECK_SECONDS)) {
                    lastCheck = System.nanoTime();
                    if (!stillValid(t)) {
                        break;
                    }
                }
                synchronized (lock) {
                    out.comment("");
                }
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        } catch (IOException e) {
            // client left during a keep-alive
        } finally {
            sub.close();
        }
    }

    private static Long longQuery(Request req, String name) {
        String v = req.query(name);
        if (v == null || v.isBlank()) {
            return null;
        }
        try {
            return Long.parseLong(v.strip());
        } catch (NumberFormatException e) {
            throw new ApiError(422, null, "Validation failed", Map.of(name, "must be a number"));
        }
    }
}

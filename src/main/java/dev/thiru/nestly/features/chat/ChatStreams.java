package dev.thiru.nestly.features.chat;

import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CountDownLatch;

/**
 * The open chat SSE streams of this process, by member. {@link #closeAll} ends a member's streams
 * at once; it is wired to {@code Devices.onSessionsEnded}, so approving or resetting a device and
 * deactivating or re-inviting a member drop live streams instead of waiting for the periodic check
 * in {@link ChatRoutes}.
 */
public final class ChatStreams {
    private final Map<Long, Set<CountDownLatch>> open = new ConcurrentHashMap<>();

    /** Registers a stream; counting down {@code gone} makes its handler return. */
    void add(long memberId, CountDownLatch gone) {
        open.computeIfAbsent(memberId, k -> ConcurrentHashMap.newKeySet()).add(gone);
    }

    void remove(long memberId, CountDownLatch gone) {
        open.computeIfPresent(memberId, (k, set) -> {
            set.remove(gone);
            return set.isEmpty() ? null : set;
        });
    }

    /** Ends every open stream of {@code memberId}. */
    public void closeAll(long memberId) {
        Set<CountDownLatch> streams = open.remove(memberId);
        if (streams != null) {
            streams.forEach(CountDownLatch::countDown);
        }
    }

    /** Number of open streams of {@code memberId} (for tests and diagnostics). */
    public int count(long memberId) {
        Set<CountDownLatch> s = open.get(memberId);
        return s == null ? 0 : s.size();
    }
}

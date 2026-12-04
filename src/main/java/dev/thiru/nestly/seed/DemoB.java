package dev.thiru.nestly.seed;

import dev.thiru.nestly.core.Deps;
import in.jolt.db.Sql;
import java.util.Map;

/**
 * Lane B demo data (hub bookings, a tournament, chat messages) for the Sunrise Residency demo PG.
 * Keys of {@code members}: owner, manager, kitchen, r1..r6 (residents, rooms already allotted).
 * Chat channels and hub resources already exist (Pgs.bootstrap).
 */
final class DemoB {
    private DemoB() {}

    static void seed(Sql sql, Deps deps, long pgId, Map<String, Long> members) {
        // Lane B adds sample rows here.
    }
}

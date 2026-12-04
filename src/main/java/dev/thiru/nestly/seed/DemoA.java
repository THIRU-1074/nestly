package dev.thiru.nestly.seed;

import dev.thiru.nestly.core.Deps;
import in.jolt.db.Sql;
import java.util.Map;

/**
 * Lane A demo data (complaints, meals, rent, menu polls/feedback) for the Sunrise Residency demo PG.
 * Keys of {@code members}: owner, manager, kitchen, r1..r6 (residents, rooms already allotted).
 */
final class DemoA {
    private DemoA() {}

    static void seed(Sql sql, Deps deps, long pgId, Map<String, Long> members) {
        // Lane A adds sample rows here.
    }
}

package dev.thiru.nestly.features;

import dev.thiru.nestly.core.Core;
import dev.thiru.nestly.core.Deps;
import in.jolt.Router;

/**
 * Feature lane B: hubs (workspace + play bookings), tournaments, chat (REST + SSE), audit log.
 * Every path is relative to /api (the Router is mounted there). Register routes here only.
 */
public final class RegistryB {
    private RegistryB() {}

    public static void register(Router api, Deps deps, Core core) {
        // Lane B features are registered here.
    }
}

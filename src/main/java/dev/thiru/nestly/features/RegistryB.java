package dev.thiru.nestly.features;

import dev.thiru.nestly.core.Core;
import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.features.audit.AuditRoutes;
import dev.thiru.nestly.features.chat.Chat;
import dev.thiru.nestly.features.chat.ChatRoutes;
import dev.thiru.nestly.features.chat.StreamTickets;
import dev.thiru.nestly.features.hubs.HubRoutes;
import dev.thiru.nestly.features.tournaments.TournamentRoutes;
import dev.thiru.nestly.features.tournaments.Tournaments;
import in.jolt.Router;
import java.security.SecureRandom;
import java.time.Duration;

/**
 * Feature lane B: hubs (workspace + play bookings), tournaments, chat (REST + SSE), audit log.
 * Every path is relative to /api (the Router is mounted there). Register routes here only.
 */
public final class RegistryB {
    private RegistryB() {}

    public static void register(Router api, Deps deps, Core core) {
        new HubRoutes(deps).register(api);
        new TournamentRoutes(deps, new Tournaments(deps, new SecureRandom())).register(api);

        StreamTickets tickets = new StreamTickets(deps.clock());
        new ChatRoutes(deps, new Chat(deps), tickets).register(api);
        core.app().every("chat-ticket-purge", Duration.ofMinutes(1), tickets::purge);

        new AuditRoutes(deps).register(api);
    }
}

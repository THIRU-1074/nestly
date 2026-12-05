package dev.thiru.nestly.core;

import dev.thiru.nestly.features.auth.Devices;
import dev.thiru.nestly.features.keys.Keys;
import dev.thiru.nestly.features.pg.Pgs;
import dev.thiru.nestly.features.rooms.Rooms;
import in.jolt.App;

/**
 * Core services handed to feature registries, in addition to {@link Deps}.
 *
 * @param app the Jolt app, for scheduled tasks ({@code app.every}) and metrics; register routes on
 *     the Router passed to the registry, not here
 * @param keys member/PG key records (end-to-end encryption; the server holds no usable key)
 */
public record Core(App app, Pgs pgs, Rooms rooms, Devices devices, Keys keys) {}

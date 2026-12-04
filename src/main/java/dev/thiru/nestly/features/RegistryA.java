package dev.thiru.nestly.features;

import dev.thiru.nestly.core.Core;
import dev.thiru.nestly.core.Deps;
import in.jolt.Router;

/**
 * Feature lane A: complaints, meals, rent, menu (polls + feedback), dashboard. Every path is
 * relative to /api (the Router is mounted there). Register routes here only.
 */
public final class RegistryA {
    private RegistryA() {}

    public static void register(Router api, Deps deps, Core core) {
        // Lane A features are registered here.
    }
}

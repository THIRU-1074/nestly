package dev.thiru.nestly.features;

import dev.thiru.nestly.core.Core;
import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.features.finance.Finance;
import dev.thiru.nestly.features.finance.FinanceRoutes;
import dev.thiru.nestly.features.inventory.Inventory;
import dev.thiru.nestly.features.inventory.InventoryRoutes;
import dev.thiru.nestly.features.rent.Rent;
import dev.thiru.nestly.features.utilities.Utilities;
import dev.thiru.nestly.features.utilities.UtilityRoutes;
import in.jolt.Router;

/**
 * Feature lane C: utility billing (meter readings, EB / internet charges), the PG's bills and
 * expenses with the finance summary, and kitchen / cleaning inventory. Room tags and the utility
 * policy live in the core rooms and settings routes. Every path is relative to /api.
 */
public final class RegistryC {
    private RegistryC() {}

    public static void register(Router api, Deps deps, Core core) {
        Finance finance = new Finance(deps, new Rent(deps));
        new UtilityRoutes(deps, core.pgs(), new Utilities(deps)).register(api);
        new FinanceRoutes(deps, finance).register(api);
        new InventoryRoutes(deps, new Inventory(deps), finance).register(api);
    }
}

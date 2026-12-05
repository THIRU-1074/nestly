package dev.thiru.nestly.features;

import dev.thiru.nestly.core.Core;
import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.features.complaints.ComplaintRoutes;
import dev.thiru.nestly.features.dashboard.DashboardRoutes;
import dev.thiru.nestly.features.meals.MealRoutes;
import dev.thiru.nestly.features.meals.Meals;
import dev.thiru.nestly.features.menu.FeedbackRoutes;
import dev.thiru.nestly.features.menu.MenuRoutes;
import dev.thiru.nestly.features.menu.PollRoutes;
import dev.thiru.nestly.features.rent.Rent;
import dev.thiru.nestly.features.rent.RentRoutes;
import in.jolt.Router;
import java.time.Duration;

/**
 * Feature lane A: complaints, meals, rent, menu (polls + feedback), dashboard. Every path is
 * relative to /api (the Router is mounted there). Register routes here only.
 */
public final class RegistryA {
    private RegistryA() {}

    public static void register(Router api, Deps deps, Core core) {
        Meals meals = new Meals(deps, core.pgs());
        Rent rent = new Rent(deps);

        new ComplaintRoutes(deps).register(api);
        new MealRoutes(deps, meals).register(api);
        new RentRoutes(deps, core.pgs(), rent).register(api);
        new MenuRoutes(deps).register(api);
        new PollRoutes(deps).register(api);
        new FeedbackRoutes(deps).register(api);
        new DashboardRoutes(deps, meals, rent, core.devices()).register(api);

        // Freeze locked meals so later pattern/override/leave edits never change them.
        core.app().every("meal-snapshot", Duration.ofMinutes(5), meals::snapshotJob);
    }
}

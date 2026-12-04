package dev.thiru.nestly.web;

import in.jolt.Request;
import java.util.Arrays;

/**
 * The authenticated principal for one request, built by {@link Gate} from the verified JWT and the
 * current database row. {@code pgId} is the tenant: every repository call takes it from here and
 * never from the URL or body, which is what keeps one PG's data invisible to another.
 *
 * @param memberId member id, 0 for the platform admin
 * @param pgId tenant id, 0 for the platform admin
 * @param deviceId the active device the token was issued for, 0 for the platform admin
 */
public record Ctx(long memberId, long pgId, Role role, String displayName, long deviceId) {

    static final String ATTR = "nestly.ctx";

    public static Ctx of(Request req) {
        Object c = req.attr(ATTR);
        if (c instanceof Ctx ctx) {
            return ctx;
        }
        throw new ApiError(401, null, "Not signed in");
    }

    public boolean isPgAdmin() {
        return role.isPgAdmin();
    }

    public boolean isKitchen() {
        return role.isKitchen();
    }

    public boolean isPlatformAdmin() {
        return role == Role.PLATFORM_ADMIN;
    }

    /** Throws 403 unless the role is one of {@code allowed}. */
    public Ctx require(Role... allowed) {
        if (Arrays.asList(allowed).contains(role)) {
            return this;
        }
        throw ApiError.forbidden("Your role cannot do this");
    }

    public Ctx requirePgAdmin() {
        return require(Role.PG_OWNER, Role.PG_MANAGER);
    }

    public Ctx requireKitchen() {
        return require(Role.PG_OWNER, Role.PG_MANAGER, Role.KITCHEN_STAFF);
    }

    /** Any member of a PG (not the platform admin). */
    public Ctx requireMember() {
        if (pgId <= 0) {
            throw ApiError.forbidden("Only PG members can do this");
        }
        return this;
    }
}

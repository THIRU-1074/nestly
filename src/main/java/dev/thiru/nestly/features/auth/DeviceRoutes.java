package dev.thiru.nestly.features.auth;

import dev.thiru.nestly.web.Ctx;
import dev.thiru.nestly.web.Http;
import in.jolt.Router;

/** Device-change approvals for PG admins (/manage) and the platform admin (/platform). */
public final class DeviceRoutes {
    private final Devices devices;

    public DeviceRoutes(Devices devices) {
        this.devices = devices;
    }

    public void register(Router r) {
        r.get("/manage/device-requests", (req, res) -> {
            Ctx ctx = Ctx.of(req).requirePgAdmin();
            res.json(devices.list(ctx, req.query("status")));
        });
        r.post("/manage/device-requests/:id/approve", (req, res) ->
                res.json(devices.decide(Ctx.of(req).requirePgAdmin(), Http.id(req, "id"), true)));
        r.post("/manage/device-requests/:id/reject", (req, res) ->
                res.json(devices.decide(Ctx.of(req).requirePgAdmin(), Http.id(req, "id"), false)));

        r.get("/platform/device-requests", (req, res) -> {
            Ctx ctx = Ctx.of(req);
            requirePlatform(ctx);
            res.json(devices.list(ctx, req.query("status")));
        });
        r.post("/platform/device-requests/:id/approve", (req, res) -> {
            Ctx ctx = Ctx.of(req);
            requirePlatform(ctx);
            res.json(devices.decide(ctx, Http.id(req, "id"), true));
        });
        r.post("/platform/device-requests/:id/reject", (req, res) -> {
            Ctx ctx = Ctx.of(req);
            requirePlatform(ctx);
            res.json(devices.decide(ctx, Http.id(req, "id"), false));
        });
    }

    static void requirePlatform(Ctx ctx) {
        ctx.require(dev.thiru.nestly.web.Role.PLATFORM_ADMIN);
    }
}

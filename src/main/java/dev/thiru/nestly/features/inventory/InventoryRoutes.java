package dev.thiru.nestly.features.inventory;

import dev.thiru.nestly.core.Codes;
import dev.thiru.nestly.core.Deps;
import dev.thiru.nestly.features.finance.Finance;
import dev.thiru.nestly.web.ApiError;
import dev.thiru.nestly.web.Ctx;
import dev.thiru.nestly.web.Http;
import dev.thiru.nestly.web.Role;
import in.jolt.Router;
import in.jolt.db.DbException;
import in.jolt.db.TxMode;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.Map;

/**
 * /api/inventory/**. Owner and manager see everything; KITCHEN_STAFF only FOOD items (CLEANING gives
 * 403 and lists are filtered); residents get 403.
 */
public final class InventoryRoutes {

    public record ItemReq(String name, String category, String unit, BigDecimal quantity, BigDecimal reorderLevel, Boolean active) {}

    public record MoveReq(
            String kind, BigDecimal quantity, Integer unitCost, Integer totalCost, String note, Boolean recordExpense, String method) {}

    /** Mirrors InventoryMoveRes in types.ts. */
    public record MoveRes(Inventory.Item item, Inventory.Move move) {}

    private final Deps deps;
    private final Inventory inventory;
    private final Finance finance;

    public InventoryRoutes(Deps deps, Inventory inventory, Finance finance) {
        this.deps = deps;
        this.inventory = inventory;
        this.finance = finance;
    }

    private static Ctx access(Ctx ctx) {
        return ctx.require(Role.PG_OWNER, Role.PG_MANAGER, Role.KITCHEN_STAFF);
    }

    private static boolean foodOnly(Ctx ctx) {
        return ctx.role() == Role.KITCHEN_STAFF;
    }

    private static void requireCategory(Ctx ctx, String category) {
        if (foodOnly(ctx) && !"FOOD".equals(category)) {
            throw ApiError.forbidden("Kitchen staff manage food items only");
        }
    }

    private static Long quantity(Http.Validation v, String field, BigDecimal q, boolean positive) {
        Long m = Inventory.milli(q);
        v.check(m != null && (!positive || m > 0), field,
                (positive ? "must be more than 0" : "must be 0 or more") + ", at most 3 decimals and at most 1000000");
        return m;
    }

    public void register(Router r) {
        r.get("/inventory/items", (req, res) -> {
            Ctx ctx = access(Ctx.of(req));
            String category = req.query("category");
            if (category == null || category.isBlank()) {
                category = foodOnly(ctx) ? "FOOD" : null;
            } else {
                Http.Validation.start().check(Inventory.CATEGORIES.contains(category), "category", "must be FOOD or CLEANING").validate();
                requireCategory(ctx, category);
            }
            res.json(inventory.items(deps.db(), ctx.pgId(), category, "true".equals(req.query("low"))));
        });

        r.post("/inventory/items", (req, res) -> {
            Ctx ctx = access(Ctx.of(req));
            ItemReq in = Http.body(req, ItemReq.class);
            Http.Validation v = Http.Validation.start()
                    .notBlank("name", in.name())
                    .maxLen("name", Http.trim(in.name()), 60)
                    .check(Inventory.CATEGORIES.contains(in.category()), "category", "must be FOOD or CLEANING")
                    .check(Inventory.UNITS.contains(in.unit()), "unit", "must be one of " + String.join(", ", Inventory.UNITS));
            long qty = in.quantity() == null ? 0 : nz(quantity(v, "quantity", in.quantity(), false));
            long reorder = in.reorderLevel() == null ? 0 : nz(quantity(v, "reorderLevel", in.reorderLevel(), false));
            v.validate();
            requireCategory(ctx, in.category());
            try {
                Inventory.Item out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                    long id = sql.insert(
                                    "INSERT INTO inventory_items (pg_id, name, category, unit, qty_milli, reorder_milli, active, created_at)"
                                            + " VALUES (?,?,?,?,0,?,?,?)",
                                    ctx.pgId(), in.name().strip(), in.category(), in.unit(), reorder,
                                    Boolean.FALSE.equals(in.active()) ? 0 : 1, deps.nowText())
                            .orElseThrow();
                    if (qty > 0) {
                        inventory.move(sql, ctx.pgId(), ctx.memberId(), id, "ADJUST", qty, qty, null, null, "Opening stock");
                    }
                    return inventory.row(sql, ctx.pgId(), id).view();
                });
                res.status(201).json(out);
            } catch (DbException e) {
                if (Codes.isUniqueViolation(e)) {
                    throw ApiError.conflict("CONFLICT", "An item named " + in.name().strip() + " already exists");
                }
                throw e;
            }
        });

        r.patch("/inventory/items/:id", (req, res) -> {
            Ctx ctx = access(Ctx.of(req));
            long id = Http.id(req, "id");
            ItemReq in = Http.body(req, ItemReq.class);
            Http.Validation v = Http.Validation.start();
            if (in.name() != null) {
                v.notBlank("name", in.name()).maxLen("name", in.name().strip(), 60);
            }
            v.check(in.category() == null || Inventory.CATEGORIES.contains(in.category()), "category", "must be FOOD or CLEANING")
                    .check(in.unit() == null || Inventory.UNITS.contains(in.unit()), "unit",
                            "must be one of " + String.join(", ", Inventory.UNITS))
                    .check(in.quantity() == null, "quantity", "record a move (PURCHASE, USE, WASTE or ADJUST) to change stock");
            Long reorder = in.reorderLevel() == null ? null : quantity(v, "reorderLevel", in.reorderLevel(), false);
            v.validate();
            try {
                Inventory.Item out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                    Inventory.ItemRow cur = inventory.row(sql, ctx.pgId(), id);
                    requireCategory(ctx, cur.category());
                    if (in.category() != null) {
                        requireCategory(ctx, in.category());
                    }
                    sql.update(
                            "UPDATE inventory_items SET name = COALESCE(?, name), category = COALESCE(?, category), unit = COALESCE(?, unit),"
                                    + " reorder_milli = COALESCE(?, reorder_milli), active = COALESCE(?, active) WHERE id = ? AND pg_id = ?",
                            in.name() == null ? null : in.name().strip(), in.category(), in.unit(), reorder,
                            in.active() == null ? null : (in.active() ? 1 : 0), id, ctx.pgId());
                    return inventory.row(sql, ctx.pgId(), id).view();
                });
                res.json(out);
            } catch (DbException e) {
                if (Codes.isUniqueViolation(e)) {
                    throw ApiError.conflict("CONFLICT", "An item with that name already exists");
                }
                throw e;
            }
        });

        r.post("/inventory/items/:id/moves", (req, res) -> {
            Ctx ctx = access(Ctx.of(req));
            long id = Http.id(req, "id");
            MoveReq in = Http.body(req, MoveReq.class);
            String kind = in.kind();
            boolean purchase = "PURCHASE".equals(kind);
            boolean recordExpense = Boolean.TRUE.equals(in.recordExpense());
            String method = in.method() == null || in.method().isBlank() ? "CASH" : in.method();
            Http.Validation v = Http.Validation.start()
                    .check(kind != null && Inventory.KINDS.contains(kind), "kind", "must be PURCHASE, USE, WASTE or ADJUST")
                    .maxLen("note", Http.trim(in.note()), 300)
                    .check(in.unitCost() == null || (in.unitCost() >= 0 && in.unitCost() <= Finance.MAX_AMOUNT), "unitCost",
                            "must be between 0 and " + Finance.MAX_AMOUNT)
                    .check(in.totalCost() == null || (in.totalCost() >= 0 && in.totalCost() <= Finance.MAX_AMOUNT), "totalCost",
                            "must be between 0 and " + Finance.MAX_AMOUNT)
                    .check(purchase || (in.unitCost() == null && in.totalCost() == null), "unitCost", "costs apply to purchases only")
                    .check(!recordExpense || purchase, "recordExpense", "only a purchase can be recorded as an expense")
                    .check(Finance.METHODS.contains(method), "method", "must be CASH, UPI, BANK_TRANSFER, CARD or CHEQUE");
            Long q = quantity(v, "quantity", in.quantity(), !"ADJUST".equals(kind));
            v.validate();
            long qty = q;
            if (recordExpense && !ctx.isPgAdmin()) {
                throw ApiError.forbidden("Only the owner or manager can record expenses");
            }
            Integer unitCost = in.unitCost();
            Integer totalCost = in.totalCost();
            if (purchase && unitCost != null && totalCost == null) {
                totalCost = BigDecimal.valueOf(qty).multiply(BigDecimal.valueOf(unitCost)).movePointLeft(3)
                        .setScale(0, RoundingMode.HALF_UP).intValueExact();
            } else if (purchase && unitCost == null && totalCost != null) {
                unitCost = BigDecimal.valueOf(totalCost).movePointRight(3)
                        .divide(BigDecimal.valueOf(qty), 0, RoundingMode.HALF_UP).intValueExact();
            }
            if (recordExpense && (totalCost == null || totalCost <= 0)) {
                throw new ApiError(422, null, "Validation failed", Map.of("totalCost", "enter the purchase cost to record it as an expense"));
            }
            Integer uc = unitCost;
            Integer tc = totalCost;
            MoveRes out = deps.db().inTransaction(TxMode.IMMEDIATE, sql -> {
                Inventory.ItemRow item = inventory.row(sql, ctx.pgId(), id);
                requireCategory(ctx, item.category());
                long delta = switch (kind) {
                    case "PURCHASE" -> qty;
                    case "ADJUST" -> qty - item.qty();
                    default -> -qty;
                };
                if (item.qty() + delta < 0) {
                    throw ApiError.conflict("INSUFFICIENT_STOCK", "Only " + Inventory.text(item.qty()) + " " + item.unit()
                            + " of " + item.name() + " in stock");
                }
                if (item.qty() + delta > Inventory.MAX_MILLI) {
                    throw new ApiError(422, null, "Validation failed", Map.of("quantity", "stock would exceed 1000000"));
                }
                long moveId = inventory.move(sql, ctx.pgId(), ctx.memberId(), id, kind, qty, delta, uc, tc, Http.trim(in.note()));
                if (recordExpense) {
                    String category = "FOOD".equals(item.category()) ? "GROCERIES" : "CLEANING_SUPPLIES";
                    String title = "Purchase: " + item.name() + " " + Inventory.text(qty) + " " + item.unit();
                    long expenseId = finance.insert(sql, ctx.pgId(), ctx.memberId(), new Finance.NewExpense(
                            category, title, "", tc, deps.today(), "PAID", deps.today(), method, null, null, null, moveId,
                            Http.trim(in.note())));
                    deps.audit().log(sql, ctx.pgId(), ctx.memberId(), "EXPENSE_CREATED",
                            "expense " + expenseId + " " + category + " Rs " + tc + " PAID: " + title);
                }
                if ("WASTE".equals(kind) || "ADJUST".equals(kind)) {
                    deps.audit().log(sql, ctx.pgId(), ctx.memberId(), "INVENTORY_" + kind,
                            item.name() + " " + Inventory.text(delta) + " " + item.unit());
                }
                return new MoveRes(inventory.row(sql, ctx.pgId(), id).view(),
                        inventory.moves(sql, ctx.pgId(), id, moveId, 1).get(0));
            });
            res.status(201).json(out);
        });

        r.get("/inventory/items/:id/moves", (req, res) -> {
            Ctx ctx = access(Ctx.of(req));
            long id = Http.id(req, "id");
            String l = req.query("limit");
            int limit = 50;
            if (l != null && !l.isBlank()) {
                try {
                    limit = Integer.parseInt(l);
                } catch (NumberFormatException e) {
                    limit = -1;
                }
                Http.Validation.start().range("limit", limit, 1, 500).validate();
            }
            Inventory.ItemRow item = inventory.row(deps.db(), ctx.pgId(), id);
            requireCategory(ctx, item.category());
            res.json(inventory.moves(deps.db(), ctx.pgId(), id, null, limit));
        });

        r.get("/inventory/summary", (req, res) -> {
            Ctx ctx = access(Ctx.of(req));
            res.json(inventory.summary(deps.db(), ctx.pgId(), foodOnly(ctx)));
        });
    }

    private static long nz(Long v) {
        return v == null ? 0 : v;
    }
}

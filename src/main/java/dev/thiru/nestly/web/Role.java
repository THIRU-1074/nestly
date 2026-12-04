package dev.thiru.nestly.web;

public enum Role {
    PLATFORM_ADMIN,
    PG_OWNER,
    PG_MANAGER,
    KITCHEN_STAFF,
    RESIDENT;

    /** Owner or manager: the "admin" of one PG. */
    public boolean isPgAdmin() {
        return this == PG_OWNER || this == PG_MANAGER;
    }

    /** Roles that run the kitchen view: admins and kitchen staff. */
    public boolean isKitchen() {
        return isPgAdmin() || this == KITCHEN_STAFF;
    }
}

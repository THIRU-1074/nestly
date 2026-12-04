package dev.thiru.nestly.core;

/**
 * What every member of a PG may see about another member. Deliberately has no phone, email or
 * address: resident-facing responses embed this type, so PII cannot leak through them.
 */
public record MemberPublic(long id, String memberCode, String displayName, String role, String room) {}

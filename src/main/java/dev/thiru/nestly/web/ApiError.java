package dev.thiru.nestly.web;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * The one exception every handler throws for a client-visible failure. Mapped to
 * application/problem+json with {@code code} (see ErrorCode in web/src/api/types.ts) and, for 422,
 * a field {@code errors} map.
 */
public final class ApiError extends RuntimeException {
    private final int status;
    private final String code;
    private final Map<String, String> errors;

    public ApiError(int status, String code, String detail) {
        this(status, code, detail, Map.of());
    }

    public ApiError(int status, String code, String detail, Map<String, String> errors) {
        super(detail, null, false, false);
        this.status = status;
        this.code = code;
        this.errors = errors;
    }

    public int status() {
        return status;
    }

    public String code() {
        return code;
    }

    public Map<String, String> errors() {
        return errors;
    }

    /** Problem body fields merged in by Jolt's problem+json support. */
    public Map<String, Object> body() {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("detail", getMessage());
        if (code != null) {
            m.put("code", code);
        }
        if (!errors.isEmpty()) {
            m.put("errors", errors);
        }
        return m;
    }

    public static ApiError notFound(String what) {
        return new ApiError(404, "NOT_FOUND", what + " not found");
    }

    public static ApiError forbidden(String detail) {
        return new ApiError(403, "FORBIDDEN", detail);
    }

    public static ApiError conflict(String code, String detail) {
        return new ApiError(409, code, detail);
    }

    public static ApiError badRequest(String detail) {
        return new ApiError(400, null, detail);
    }
}

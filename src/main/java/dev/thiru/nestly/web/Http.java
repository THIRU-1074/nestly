package dev.thiru.nestly.web;

import in.jolt.Request;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.format.DateTimeParseException;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.regex.Pattern;

/** Small request helpers shared by every route class. */
public final class Http {
    private Http() {}

    /** A positive long path parameter, else 404 (an id that cannot exist is "not found"). */
    public static long id(Request req, String name) {
        String v = req.param(name);
        try {
            long id = Long.parseLong(v);
            if (id > 0) {
                return id;
            }
        } catch (NumberFormatException | NullPointerException e) {
            // fall through
        }
        throw ApiError.notFound("Resource");
    }

    /** The JSON body as {@code type}; 400 if missing or malformed. */
    public static <T> T body(Request req, Class<T> type) {
        T t = req.body(type);
        if (t == null) {
            throw ApiError.badRequest("A JSON body is required");
        }
        return t;
    }

    public static LocalDate date(String v, String field) {
        try {
            return LocalDate.parse(v);
        } catch (DateTimeParseException | NullPointerException e) {
            throw Validation.single(field, "must be a date YYYY-MM-DD");
        }
    }

    public static LocalDate queryDate(Request req, String name, LocalDate fallback) {
        String v = req.query(name);
        return v == null || v.isBlank() ? fallback : date(v, name);
    }

    public static LocalTime time(String v, String field) {
        try {
            return LocalTime.parse(v);
        } catch (DateTimeParseException | NullPointerException e) {
            throw Validation.single(field, "must be a time HH:mm");
        }
    }

    public static String trim(String s) {
        return s == null ? "" : s.strip();
    }

    /** Collects field errors and throws one 422 with all of them. */
    public static final class Validation {
        private final Map<String, String> errors = new LinkedHashMap<>();

        public static Validation start() {
            return new Validation();
        }

        static ApiError single(String field, String msg) {
            return new ApiError(422, null, "Validation failed", Map.of(field, msg));
        }

        public Validation notBlank(String field, String v) {
            if (v == null || v.isBlank()) {
                errors.putIfAbsent(field, "is required");
            }
            return this;
        }

        public Validation maxLen(String field, String v, int max) {
            if (v != null && v.length() > max) {
                errors.putIfAbsent(field, "must be at most " + max + " characters");
            }
            return this;
        }

        public Validation minLen(String field, String v, int min) {
            if (v == null || v.length() < min) {
                errors.putIfAbsent(field, "must be at least " + min + " characters");
            }
            return this;
        }

        public Validation range(String field, long v, long min, long max) {
            if (v < min || v > max) {
                errors.putIfAbsent(field, "must be between " + min + " and " + max);
            }
            return this;
        }

        public Validation matches(String field, String v, Pattern p, String msg) {
            if (v == null || !p.matcher(v).matches()) {
                errors.putIfAbsent(field, msg);
            }
            return this;
        }

        public Validation check(boolean ok, String field, String msg) {
            if (!ok) {
                errors.putIfAbsent(field, msg);
            }
            return this;
        }

        public void validate() {
            if (!errors.isEmpty()) {
                throw new ApiError(422, null, "Validation failed", Map.copyOf(errors));
            }
        }
    }
}

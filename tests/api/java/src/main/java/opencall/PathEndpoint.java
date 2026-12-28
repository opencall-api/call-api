package opencall;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import io.javalin.http.Context;

import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.LocalDate;
import java.util.*;
import java.util.regex.Pattern;

/**
 * Path addresses: POST /ops/{path}/{version} for every operation, and
 * GET /ops/{path}/{version}/{arg}... for those with a `get` block.
 */
public final class PathEndpoint {

    /** Context attribute with the operation a POST address names. */
    static final String OP = "opencall.op";

    private static final Pattern VERSION = Pattern.compile("v[1-9][0-9]*");
    private static final Pattern QUOTED_ETAG = Pattern.compile("\"[^\"]*\"");
    private static final ObjectMapper mapper = new ObjectMapper();
    private static final ObjectMapper canonical = new ObjectMapper()
        .configure(SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS, true);

    private final Map<String, Map<String, Object>> entries = new HashMap<>();

    @SuppressWarnings("unchecked")
    PathEndpoint(Map<String, Object> registry) {
        for (Map<String, Object> entry : (List<Map<String, Object>>) registry.get("operations")) {
            entries.put((String) entry.get("op"), entry);
        }
    }

    record Address(String op, List<String> rawArgs) {}

    /**
     * Split an undecoded path. Null when it is not an operation address
     * (polling, chunks, other routes).
     */
    static Address parse(String rawPath) {
        if (!rawPath.startsWith("/ops/")) return null;
        // The limit of -1 keeps trailing empty segments.
        List<String> segments = List.of(rawPath.substring("/ops/".length()).split("/", -1));
        for (int i = 1; i < segments.size(); i++) {
            if (!VERSION.matcher(segments.get(i)).matches()) continue;
            List<String> names = segments.subList(0, i);
            List<String> rawArgs = segments.subList(i + 1, segments.size());
            // "/ops/a.b/v1" must not become a second address for a.b:v1.
            boolean isAlias = names.stream().anyMatch(n -> n.isEmpty() || n.contains("."));
            return new Address(isAlias ? "" : String.join(".", names) + ":" + segments.get(i), rawArgs);
        }
        return null;
    }

    /** Runs before routing, which would decode the path. */
    void before(Context ctx) {
        Address address = parse(ctx.req().getRequestURI());
        if (address == null) return;
        Map<String, Object> entry = entries.get(address.op());

        switch (ctx.req().getMethod()) {
            case "GET", "HEAD" -> {
                handleGet(ctx, entry, address.rawArgs());
                ctx.skipRemainingHandlers();
            }
            case "POST" -> {
                if (entry != null && !address.rawArgs().isEmpty()) {
                    if (entry.containsKey("get")) {
                        refuse(ctx, 405, "METHOD_NOT_ALLOWED", "Send POST arguments in the body, not the address", "GET, HEAD");
                    } else {
                        refuse(ctx, 400, "INVALID_REQUEST", address.op() + " does not take arguments in the address", null);
                    }
                    ctx.skipRemainingHandlers();
                } else {
                    ctx.attribute(OP, address.op());
                }
            }
            default -> { }
        }
    }

    @SuppressWarnings("unchecked")
    private static void handleGet(Context ctx, Map<String, Object> entry, List<String> rawArgs) {
        if (entry == null) {
            refuse(ctx, 400, "UNKNOWN_OP", "No operation at this address", null);
            return;
        }
        String op = (String) entry.get("op");
        boolean removed = isRemoved(op);

        if (!entry.containsKey("get") && !removed) {
            if (rawArgs.isEmpty()) {
                refuse(ctx, 405, "METHOD_NOT_ALLOWED", op + " does not allow GET", "POST");
            } else {
                refuse(ctx, 400, "INVALID_REQUEST", op + " does not take arguments in the address", null);
            }
            return;
        }

        Map<String, Object> args = new LinkedHashMap<>();
        if (!removed) {
            List<String> names = ((Map<String, List<String>>) entry.get("get")).get("path");
            if (ctx.req().getQueryString() != null) {
                refuse(ctx, 400, "INVALID_REQUEST", "A GET operation call cannot have a query string", null);
                return;
            }
            if (rawArgs.size() != names.size()) {
                refuse(ctx, 400, "INVALID_REQUEST", op + " takes " + names.size() + " argument(s) in the address", null);
                return;
            }
            for (int i = 0; i < names.size(); i++) {
                String value = decode(rawArgs.get(i));
                if (value == null) {
                    refuse(ctx, 400, "INVALID_REQUEST", "'" + names.get(i) + "' is not valid percent-encoded UTF-8", null);
                    return;
                }
                if (value.isEmpty() || value.equals(".") || value.equals("..")) {
                    refuse(ctx, 400, "INVALID_REQUEST", "'" + names.get(i) + "' cannot be empty, '.' or '..'; use POST", null);
                    return;
                }
                args.put(names.get(i), value);
            }
        }

        Map<String, Object> envelope = new LinkedHashMap<>();
        envelope.put("op", op);
        envelope.put("args", args);
        Map<String, Object> response = Router.handleCall(envelope, ctx.header("Authorization"), null);
        int status = (int) response.get("status");
        Map<String, Object> body = (Map<String, Object>) response.get("body");
        Map<String, Object> cache = (Map<String, Object>) entry.getOrDefault("cache", Map.of());

        // Only a complete result may be cached. A domain error is also a 200.
        if (status != 200 || !"complete".equals(body.get("state")) || !Boolean.TRUE.equals(cache.get("enabled"))) {
            ctx.header("Cache-Control", "no-store");
            send(ctx, status, body);
            return;
        }

        String etag = etag(op, body.get("result"));
        ctx.header("Cache-Control", "private, max-age=" + cache.get("ttl"))
            .header("ETag", etag)
            .header("Vary", "Authorization");
        String ifNoneMatch = ctx.header("If-None-Match");
        if (ifNoneMatch != null && matches(ifNoneMatch, etag)) {
            ctx.status(304);
            return;
        }
        send(ctx, 200, body);
    }

    private static boolean isRemoved(String op) {
        String sunset = Operations.OPERATIONS.get(op).sunset;
        return sunset != null && LocalDate.now().isAfter(LocalDate.parse(sunset));
    }

    /** Percent-decode one segment. Null when it is malformed or not UTF-8. */
    private static String decode(String raw) {
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        byte[] in = raw.getBytes(StandardCharsets.UTF_8);
        for (int i = 0; i < in.length; i++) {
            if (in[i] != '%') {
                bytes.write(in[i]);
                continue;
            }
            if (i + 2 >= in.length) return null;
            int high = Character.digit(in[i + 1], 16);
            int low = Character.digit(in[i + 2], 16);
            if (high < 0 || low < 0) return null;
            bytes.write(high * 16 + low);
            i += 2;
        }
        try {
            // A new decoder reports bad input. String's constructor would replace it.
            return StandardCharsets.UTF_8.newDecoder().decode(ByteBuffer.wrap(bytes.toByteArray())).toString();
        } catch (CharacterCodingException e) {
            return null;
        }
    }

    private static String etag(String op, Object result) {
        try {
            // Through JSON first, so that objects become maps, which sort.
            Object value = mapper.readValue(mapper.writeValueAsBytes(result), new TypeReference<Object>() {});
            byte[] input = (op + canonical.writeValueAsString(value)).getBytes(StandardCharsets.UTF_8);
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(input);
            return "W/\"sha256:" + HexFormat.of().formatHex(hash) + "\"";
        } catch (Exception e) {
            throw new RuntimeException(e);
        }
    }

    private static boolean matches(String ifNoneMatch, String etag) {
        return ifNoneMatch.trim().equals("*")
            || QUOTED_ETAG.matcher(ifNoneMatch).results().anyMatch(m -> m.group().equals(etag.substring(2)));
    }

    private static void refuse(Context ctx, int status, String code, String message, String allow) {
        ctx.header("Cache-Control", "no-store");
        if (allow != null) ctx.header("Allow", allow);
        Map<String, Object> body = new LinkedHashMap<>();
        body.put("requestId", UUID.randomUUID().toString());
        body.put("state", "error");
        body.put("error", Map.of("code", code, "message", message));
        send(ctx, status, body);
    }

    private static void send(Context ctx, int status, Object body) {
        ctx.status(status).contentType("application/json");
        if (!"HEAD".equals(ctx.req().getMethod())) ctx.json(body);
    }
}

package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

// Path addresses: POST /ops/{path}/{version} for every operation, and
// GET /ops/{path}/{version}/{arg}... for those with a "get" block.

var (
	versionSegment = regexp.MustCompile(`^v[1-9][0-9]*$`)
	quotedETag     = regexp.MustCompile(`"[^"]*"`)
)

type address struct {
	op      string
	rawArgs []string
}

// parseAddress splits an undecoded path. It returns nil when the path is not
// an operation address (polling, chunks, other routes).
func parseAddress(rawPath string) *address {
	if !strings.HasPrefix(rawPath, "/ops/") {
		return nil
	}
	segments := strings.Split(strings.TrimPrefix(rawPath, "/ops/"), "/")
	for i, segment := range segments {
		if i == 0 || !versionSegment.MatchString(segment) {
			continue
		}
		for _, name := range segments[:i] {
			// "/ops/a.b/v1" must not become a second address for a.b:v1.
			if name == "" || strings.Contains(name, ".") {
				return &address{rawArgs: segments[i+1:]}
			}
		}
		return &address{op: strings.Join(segments[:i], ".") + ":" + segment, rawArgs: segments[i+1:]}
	}
	return nil
}

func entriesByOp(registry map[string]interface{}) map[string]map[string]interface{} {
	entries := make(map[string]map[string]interface{})
	for _, item := range registry["operations"].([]interface{}) {
		entry := item.(map[string]interface{})
		entries[entry["op"].(string)] = entry
	}
	return entries
}

func send(w http.ResponseWriter, method string, status int, body interface{}) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	if method != http.MethodHead {
		json.NewEncoder(w).Encode(body)
	}
}

func refuse(w http.ResponseWriter, method string, status int, code, message, allow string) {
	w.Header().Set("Cache-Control", "no-store")
	if allow != "" {
		w.Header().Set("Allow", allow)
	}
	send(w, method, status, map[string]interface{}{
		"requestId": newUUID(),
		"state":     "error",
		"error":     map[string]interface{}{"code": code, "message": message},
	})
}

// refusePostArguments reports whether it answered the request.
func refusePostArguments(w http.ResponseWriter, entry map[string]interface{}, rawArgs []string) bool {
	if entry == nil || len(rawArgs) == 0 {
		return false
	}
	if entry["get"] != nil {
		refuse(w, "POST", 405, "METHOD_NOT_ALLOWED", "Send POST arguments in the body, not the address", "GET, HEAD")
	} else {
		refuse(w, "POST", 400, "INVALID_REQUEST", fmt.Sprintf("%s does not take arguments in the address", entry["op"]), "")
	}
	return true
}

func isRemoved(op string) bool {
	sunset, err := time.Parse("2006-01-02", operations[op].sunset)
	return err == nil && time.Now().After(sunset)
}

// resultETag hashes the result as JSON with sorted keys.
func resultETag(op string, result interface{}) (string, error) {
	data, err := json.Marshal(result)
	if err != nil {
		return "", err
	}
	// Decode into maps, which Marshal writes in key order. Structs are not sorted.
	var value interface{}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.UseNumber()
	if err := decoder.Decode(&value); err != nil {
		return "", err
	}
	canonical, err := json.Marshal(value)
	if err != nil {
		return "", err
	}
	return fmt.Sprintf(`W/"sha256:%x"`, sha256.Sum256(append([]byte(op), canonical...))), nil
}

func matchesETag(ifNoneMatch, etag string) bool {
	if strings.TrimSpace(ifNoneMatch) == "*" {
		return true
	}
	for _, candidate := range quotedETag.FindAllString(ifNoneMatch, -1) {
		if candidate == strings.TrimPrefix(etag, "W/") {
			return true
		}
	}
	return false
}

// withGetOperations answers GET and HEAD operation calls and passes everything
// else on. It runs before the router, which would decode the path.
func withGetOperations(entries map[string]map[string]interface{}, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			next.ServeHTTP(w, r)
			return
		}
		addr := parseAddress(r.URL.EscapedPath())
		if addr == nil {
			next.ServeHTTP(w, r)
			return
		}
		handleGet(w, r, entries[addr.op], addr.rawArgs)
	})
}

func handleGet(w http.ResponseWriter, r *http.Request, entry map[string]interface{}, rawArgs []string) {
	if entry == nil {
		refuse(w, r.Method, 400, "UNKNOWN_OP", "No operation at this address", "")
		return
	}
	op := entry["op"].(string)
	removed := isRemoved(op)
	get, allowsGet := entry["get"].(map[string]interface{})

	if !allowsGet && !removed {
		if len(rawArgs) > 0 {
			refuse(w, r.Method, 400, "INVALID_REQUEST", op+" does not take arguments in the address", "")
		} else {
			refuse(w, r.Method, 405, "METHOD_NOT_ALLOWED", op+" does not allow GET", "POST")
		}
		return
	}

	args := map[string]interface{}{}
	if !removed {
		names := get["path"].([]interface{})
		if r.URL.RawQuery != "" || r.URL.ForceQuery {
			refuse(w, r.Method, 400, "INVALID_REQUEST", "A GET operation call cannot have a query string", "")
			return
		}
		if len(rawArgs) != len(names) {
			refuse(w, r.Method, 400, "INVALID_REQUEST", fmt.Sprintf("%s takes %d argument(s) in the address", op, len(names)), "")
			return
		}
		for i, raw := range rawArgs {
			value, err := url.PathUnescape(raw)
			if err != nil || !utf8.ValidString(value) {
				refuse(w, r.Method, 400, "INVALID_REQUEST", fmt.Sprintf("%q is not valid percent-encoded UTF-8", names[i]), "")
				return
			}
			if value == "" || value == "." || value == ".." {
				refuse(w, r.Method, 400, "INVALID_REQUEST", fmt.Sprintf("%q cannot be empty, \".\" or \"..\"; use POST", names[i]), "")
				return
			}
			args[names[i].(string)] = value
		}
	}

	response := handleCall(map[string]interface{}{"op": op, "args": args}, r.Header.Get("Authorization"), nil)
	status := response["status"].(int)
	body := response["body"].(map[string]interface{})
	cache, _ := entry["cache"].(map[string]interface{})

	// Only a complete result may be cached. A domain error is also a 200.
	if status != 200 || body["state"] != "complete" || cache["enabled"] != true {
		w.Header().Set("Cache-Control", "no-store")
		send(w, r.Method, status, body)
		return
	}

	etag, err := resultETag(op, body["result"])
	if err != nil {
		refuse(w, r.Method, 500, "INTERNAL_ERROR", err.Error(), "")
		return
	}
	w.Header().Set("Cache-Control", fmt.Sprintf("private, max-age=%d", cache["ttl"]))
	w.Header().Set("ETag", etag)
	w.Header().Set("Vary", "Authorization")
	if inm := r.Header.Get("If-None-Match"); inm != "" && matchesETag(inm, etag) {
		w.WriteHeader(304)
		return
	}
	send(w, r.Method, 200, body)
}

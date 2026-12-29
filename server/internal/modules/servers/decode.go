package servers

import (
	"encoding/json"
	"net/http"
)

func decodeLenient(r *http.Request, v any) error {
	if r.Body == nil || r.ContentLength == 0 {
		return nil
	}
	return json.NewDecoder(r.Body).Decode(v)
}

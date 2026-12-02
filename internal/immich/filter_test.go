package immich

import (
	"encoding/json"
	"testing"
	"time"
)

func TestParseUserFiltersSingleAndNestedOr(t *testing.T) {
	raw := `{
		"personIds": {"all": ["p1", "p2"]},
		"isFavorite": {"eq": true},
		"or": [
			{"country": {"in": ["Japan", "Italy"]}},
			{"albumIds": {"any": ["a1"]}}
		]
	}`

	filters, err := ParseUserFilters(raw, []string{"alice", "bob"})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}

	f, ok := filters.ForUser("alice")
	if !ok {
		t.Fatalf("expected filter for alice")
	}

	if len(f.PersonIDs.All) != 2 || f.PersonIDs.All[0] != "p1" {
		t.Errorf("unexpected personIds: %+v", f.PersonIDs)
	}
	if f.IsFavorite.Eq == nil || !*f.IsFavorite.Eq {
		t.Errorf("expected isFavorite=true")
	}
	if f.Or == nil || len(*f.Or) != 2 {
		t.Fatalf("expected 2 OR branches, got %+v", f.Or)
	}
	if len((*f.Or)[0].Country.In) != 2 {
		t.Errorf("expected 2 countries in first OR branch, got %+v", (*f.Or)[0].Country)
	}
}

func TestDateOnlyUpperBoundsCoverWholeDay(t *testing.T) {
	filters, err := ParseUserFilters(`{"takenAt":{"gte":"2026-11-20","lte":"2026-11-20"},"createdAt":{"gt":"2026-11-19","lt":"2026-11-21"},"takenBefore":"2026-12-01"}`, nil)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	f, _ := filters.ForUser("")

	wantStart := time.Date(2026, 11, 20, 0, 0, 0, 0, time.UTC)
	if !f.TakenAt.Gte.Equal(wantStart) {
		t.Errorf("gte should stay at start of day, got %v", f.TakenAt.Gte)
	}
	// takenBefore is also an upper bound and overrides takenAt.lte
	wantEnd := time.Date(2026, 12, 1, 23, 59, 59, int(999*time.Millisecond), time.UTC)
	if !f.TakenAt.Lte.Equal(wantEnd) {
		t.Errorf("takenBefore date-only should resolve to end of day, got %v", f.TakenAt.Lte)
	}
	if !f.CreatedAt.Gt.Equal(time.Date(2026, 11, 19, 23, 59, 59, int(999*time.Millisecond), time.UTC)) {
		t.Errorf("gt date-only should resolve to end of day, got %v", f.CreatedAt.Gt)
	}
	if !f.CreatedAt.Lt.Equal(time.Date(2026, 11, 21, 0, 0, 0, 0, time.UTC)) {
		t.Errorf("lt date-only should stay at start of day, got %v", f.CreatedAt.Lt)
	}

	// Explicit timestamps are never shifted
	filters, err = ParseUserFilters(`{"takenAt":{"lte":"2026-11-20T10:00:00Z"}}`, nil)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	f, _ = filters.ForUser("")
	if !f.TakenAt.Lte.Equal(time.Date(2026, 11, 20, 10, 0, 0, 0, time.UTC)) {
		t.Errorf("explicit timestamp must be preserved, got %v", f.TakenAt.Lte)
	}
}

func TestNullableAndZeroFiltersRoundTrip(t *testing.T) {
	// Empty filter must omit all nullable/number objects
	emptyBytes, err := json.Marshal(SearchFilter{})
	if err != nil {
		t.Fatalf("marshal empty: %v", err)
	}
	if string(emptyBytes) != "{}" {
		t.Fatalf("expected empty SearchFilter to marshal as {}, got %s", string(emptyBytes))
	}

	raw := `{"country":{"eq":null},"city":{"ne":null},"rating":{"eq":0},"fileSizeInBytes":{"gte":10485760,"lte":52428800}}`
	filters, err := ParseUserFilters(raw, nil)
	if err != nil {
		t.Fatalf("ParseUserFilters: %v", err)
	}
	f, _ := filters.ForUser("")
	if !f.Country.EqNull || !f.City.NeNull {
		t.Fatalf("expected EqNull on country and NeNull on city, got %+v / %+v", f.Country, f.City)
	}
	if f.Rating.Eq == nil || *f.Rating.Eq != 0 {
		t.Fatalf("expected rating.eq=0, got %+v", f.Rating)
	}
	if f.FileSizeInBytes.Gte == nil || *f.FileSizeInBytes.Gte != 10485760 || f.FileSizeInBytes.Lte == nil || *f.FileSizeInBytes.Lte != 52428800 {
		t.Fatalf("unexpected fileSizeInBytes: %+v", f.FileSizeInBytes)
	}

	out, err := json.Marshal(f)
	if err != nil {
		t.Fatalf("remarshal: %v", err)
	}
	var roundTripped map[string]any
	if err := json.Unmarshal(out, &roundTripped); err != nil {
		t.Fatalf("unmarshal remarshaled: %v", err)
	}
	if cMap, ok := roundTripped["country"].(map[string]any); !ok || cMap["eq"] != nil || len(cMap) != 1 {
		t.Errorf("expected country={eq:null}, got %v", roundTripped["country"])
	}
	if _, hasEq := roundTripped["country"].(map[string]any)["eq"]; !hasEq {
		t.Errorf("country.eq key missing")
	}
	if cityMap, ok := roundTripped["city"].(map[string]any); !ok || cityMap["ne"] != nil || len(cityMap) != 1 {
		t.Errorf("expected city={ne:null}, got %v", roundTripped["city"])
	}
	if rMap, ok := roundTripped["rating"].(map[string]any); !ok || rMap["eq"] != float64(0) {
		t.Errorf("expected rating={eq:0}, got %v", roundTripped["rating"])
	}

	// Also verify rating null/not-null
	filters2, err := ParseUserFilters(`{"rating":{"eq":null},"make":{"ne":null}}`, nil)
	if err != nil {
		t.Fatalf("ParseUserFilters 2: %v", err)
	}
	f2, _ := filters2.ForUser("")
	if !f2.Rating.EqNull || !f2.Make.NeNull {
		t.Fatalf("expected rating.EqNull and make.NeNull, got %+v / %+v", f2.Rating, f2.Make)
	}
	out2, err := json.Marshal(f2)
	if err != nil {
		t.Fatalf("remarshal 2: %v", err)
	}
	var rt2 map[string]map[string]any
	if err := json.Unmarshal(out2, &rt2); err != nil {
		t.Fatalf("unmarshal 2: %v", err)
	}
	if v, exists := rt2["rating"]["eq"]; !exists || v != nil {
		t.Errorf("expected rating.eq=null, got %v (exists=%v)", v, exists)
	}
	if v, exists := rt2["make"]["ne"]; !exists || v != nil {
		t.Errorf("expected make.ne=null, got %v (exists=%v)", v, exists)
	}
}

func TestParseUserFiltersUnwrapsRequestBody(t *testing.T) {
	raw := `{
		"filter": {
			"country": {"eq": "Switzerland"}
		},
		"size": 24,
		"withExif": true
	}`

	filters, err := ParseUserFilters(raw, nil)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	f, ok := filters.ForUser("")
	if !ok || f.Country.Eq != "Switzerland" {
		t.Errorf("expected unwrapped filter with Country=Switzerland, got %+v", f)
	}
}

func TestInvertedFilterPatternsRoundTrip(t *testing.T) {
	// 1. Nullable complement OR branches: country notIn Japan OR country eq null
	rawCountry := `{"or":[{"country":{"notIn":["Japan"]}},{"country":{"eq":null}}]}`
	filters, err := ParseUserFilters(rawCountry, nil)
	if err != nil {
		t.Fatalf("ParseUserFilters country: %v", err)
	}
	f, _ := filters.ForUser("")
	eff := ApplyDefaultConstraints(f, true, false)
	out, err := json.Marshal(eff)
	if err != nil {
		t.Fatalf("marshal country: %v", err)
	}
	var parsed map[string]any
	if err := json.Unmarshal(out, &parsed); err != nil {
		t.Fatalf("unmarshal country: %v", err)
	}
	orList, ok := parsed["or"].([]any)
	if !ok || len(orList) != 2 {
		t.Fatalf("expected 2 OR branches for country complement, got %v", parsed["or"])
	}
	b0 := orList[0].(map[string]any)
	b1 := orList[1].(map[string]any)
	if c0 := b0["country"].(map[string]any); len(c0["notIn"].([]any)) != 1 || c0["notIn"].([]any)[0] != "Japan" {
		t.Errorf("unexpected branch 0 country: %v", c0)
	}
	if c1 := b1["country"].(map[string]any); c1["eq"] != nil {
		t.Errorf("expected branch 1 country eq=null, got %v", c1)
	}

	// 2. Nullable rating complement + boolean negation
	rawRating := `{"isFavorite":{"eq":false},"or":[{"rating":{"lt":4}},{"rating":{"eq":null}}]}`
	filters, err = ParseUserFilters(rawRating, nil)
	if err != nil {
		t.Fatalf("ParseUserFilters rating: %v", err)
	}
	f, _ = filters.ForUser("")
	out, err = json.Marshal(f)
	if err != nil {
		t.Fatalf("marshal rating: %v", err)
	}
	var parsedRating map[string]any
	if err := json.Unmarshal(out, &parsedRating); err != nil {
		t.Fatalf("unmarshal rating: %v", err)
	}
	if fav := parsedRating["isFavorite"].(map[string]any); fav["eq"] != false {
		t.Errorf("expected isFavorite.eq=false, got %v", fav)
	}
	ratingOr := parsedRating["or"].([]any)
	if len(ratingOr) != 2 {
		t.Fatalf("expected 2 OR branches for rating complement, got %v", ratingOr)
	}
	if r0 := ratingOr[0].(map[string]any)["rating"].(map[string]any); r0["lt"] != float64(4) {
		t.Errorf("expected rating.lt=4, got %v", r0)
	}
	if r1 := ratingOr[1].(map[string]any)["rating"].(map[string]any); r1["eq"] != nil {
		t.Errorf("expected rating.eq=null, got %v", r1)
	} else if _, exists := r1["eq"]; !exists {
		t.Errorf("expected rating.eq key to exist")
	}

	// 3. Date gap / outside-between complement
	rawDates := `{"or":[{"takenAt":{"lt":"2025-01-01"}},{"takenAt":{"gt":"2025-03-31","lt":"2025-06-01"}},{"takenAt":{"gt":"2025-08-31"}}]}`
	filters, err = ParseUserFilters(rawDates, nil)
	if err != nil {
		t.Fatalf("ParseUserFilters dates: %v", err)
	}
	f, _ = filters.ForUser("")
	if f.Or == nil || len(*f.Or) != 3 {
		t.Fatalf("expected 3 date complement branches, got %+v", f.Or)
	}
	wantStart := time.Date(2025, 1, 1, 0, 0, 0, 0, time.UTC)
	wantEnd := time.Date(2025, 3, 31, 23, 59, 59, int(999*time.Millisecond), time.UTC)
	if !(*f.Or)[0].TakenAt.Lt.Equal(wantStart) {
		t.Errorf("expected branch 0 lt=2025-01-01T00:00:00Z, got %v", (*f.Or)[0].TakenAt.Lt)
	}
	if !(*f.Or)[1].TakenAt.Gt.Equal(wantEnd) {
		t.Errorf("expected branch 1 gt=2025-03-31T23:59:59.999Z, got %v", (*f.Or)[1].TakenAt.Gt)
	}

	// 4. Negated media type & visibility preserved by ApplyDefaultConstraints
	rawMediaVis := `{"type":{"notIn":["VIDEO"]},"visibility":{"notIn":["archive"]}}`
	filters, err = ParseUserFilters(rawMediaVis, nil)
	if err != nil {
		t.Fatalf("ParseUserFilters media/vis: %v", err)
	}
	f, _ = filters.ForUser("")
	eff = ApplyDefaultConstraints(f, true, false)
	if len(eff.Type.In) != 0 || len(eff.Type.NotIn) != 1 || eff.Type.NotIn[0] != VideoType {
		t.Errorf("expected type.notIn=[VIDEO] without injected defaults, got %+v", eff.Type)
	}
	if len(eff.Visibility.In) != 0 || len(eff.Visibility.NotIn) != 1 || eff.Visibility.NotIn[0] != Archive {
		t.Errorf("expected visibility.notIn=[archive] without injected defaults, got %+v", eff.Visibility)
	}

	// 5. Multi-person all negation, fileSizeInBytes lt, and description notLike
	rawMisc := `{"fileSizeInBytes":{"lt":10485760},"description":{"notLike":"IMG\\_%"},"or":[{"personIds":{"none":["p1"]}},{"personIds":{"none":["p2"]}}]}`
	filters, err = ParseUserFilters(rawMisc, nil)
	if err != nil {
		t.Fatalf("ParseUserFilters misc: %v", err)
	}
	f, _ = filters.ForUser("")
	out, err = json.Marshal(f)
	if err != nil {
		t.Fatalf("marshal misc: %v", err)
	}
	var parsedMisc map[string]any
	if err := json.Unmarshal(out, &parsedMisc); err != nil {
		t.Fatalf("unmarshal misc: %v", err)
	}
	if fsMap := parsedMisc["fileSizeInBytes"].(map[string]any); fsMap["lt"] != float64(10485760) {
		t.Errorf("expected fileSizeInBytes.lt=10485760, got %v", fsMap)
	}
	if descMap := parsedMisc["description"].(map[string]any); descMap["notLike"] != "IMG\\_%" {
		t.Errorf("expected description.notLike='IMG\\_%%', got %v", descMap)
	}
	if pOr := parsedMisc["or"].([]any); len(pOr) != 2 {
		t.Errorf("expected 2 personIds.none branches, got %v", pOr)
	}
}

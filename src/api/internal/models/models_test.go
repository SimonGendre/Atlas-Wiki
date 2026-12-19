package models

import (
	"reflect"
	"testing"
)

func TestNormalizePropertyKey(t *testing.T) {
	cases := []struct {
		in   string
		want string
	}{
		{"Region", "region"},
		{"  REGION  ", "region"},
		{"region", "region"},
		{"In-World Era", "in-world era"},
		{"   ", ""},
	}
	for _, tc := range cases {
		if got := NormalizePropertyKey(tc.in); got != tc.want {
			t.Errorf("NormalizePropertyKey(%q) = %q, want %q", tc.in, got, tc.want)
		}
	}
}

func TestNormalizeProperties(t *testing.T) {
	in := map[string]string{
		"Region":    "Old North",
		"region":    "Salt Reach",
		" Status ":  "Active",
		"   ":       "ignored",
		"Faction":   "Archive",
		"faction":   "",
	}
	got := NormalizeProperties(in)
	want := map[string]string{
		"region":  "Salt Reach",
		"status":  "Active",
		"faction": "Archive",
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("NormalizeProperties() = %#v, want %#v", got, want)
	}
}

func TestParseAndMarshalProperties(t *testing.T) {
	raw := `{"Region":"Highspire","STATUS":"Active","   ":"drop"}`
	parsed := ParseProperties(raw)
	want := map[string]string{
		"region": "Highspire",
		"status": "Active",
	}
	if !reflect.DeepEqual(parsed, want) {
		t.Fatalf("ParseProperties() = %#v, want %#v", parsed, want)
	}

	marshaled := MarshalProperties(map[string]string{"Region": "North", "region": "South"})
	if marshaled != `{"region":"South"}` {
		t.Fatalf("MarshalProperties() = %s, want {\"region\":\"South\"}", marshaled)
	}
}

package soar

import (
	"reflect"
	"testing"
)

func TestExplicitCandidatesOnly(t *testing.T) {
	cfg := Discovery{
		Enabled: true, Country: "IR", Candidates: []string{"192.0.2.15:53", "2001:db8::1", "192.0.2.15"}, SampleRanges: 32, ExplicitCandidatesOnly: true,
	}
	cfg.setDefaults()
	want := []string{"192.0.2.15:53", "[2001:db8::1]:53"}
	if got := cfg.candidates(); !reflect.DeepEqual(got, want) {
		t.Fatalf("explicit-only candidates = %v, want %v", got, want)
	}
}

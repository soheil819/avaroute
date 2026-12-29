# AvaRoute upstream pin

These sources are the Go module archive for `github.com/getlantern/soar`
at `v0.2.7-0.20261201192710-8e947a773379`
(commit `8e947a7733796954418fbc0027d6f81ea8ec71fb`), whose archive
checksum is in the parent module's go.sum. Apache-2.0; see LICENSE.

The only source modification is to add an opt-in
`Discovery.ExplicitCandidatesOnly` field in discover.go and return after
the caller-provided cache/candidate list when it is set. This preserves the
official DNS wire protocol and discovery health logic but makes resolver
discovery bounded by the app's validated user/physical-network allowlist.
Added `explicit_candidates_test.go` tests the candidate scope. Default upstream
behavior when unset is unchanged.

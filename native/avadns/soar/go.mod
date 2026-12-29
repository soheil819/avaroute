module avaroute/avadns/soar

go 1.26.0

require (
	github.com/getlantern/soar v0.2.7-0.20261201192710-8e947a773379
	golang.org/x/sys v0.45.0
)

require golang.org/x/crypto v0.52.0 // indirect

// Upstream pinned source with a narrow, opt-in resolver-discovery scope control.
replace github.com/getlantern/soar => ./upstream

# AvaClient macOS motion review

Visual reference: public Android 1.4.3 Neon client. The design-only Gemini conversation exported an inert three-frame SVG with synthetic labels and readings. No app source or user data was sent to Gemini.

The review recommended a 480×680pt default, 420pt minimum width, captive status and diagnostics, a 204–236pt orbital canvas, understated satellite motion, a 1.1-second handshake sweep, a single short mint lock pulse, and distinct coral error styling. The native implementation adapts those ideas without adding fake metrics: throughput comes only from the actual existing counters, a compact layout keeps the operational cards near the power control, and failed-state diagnostics take precedence over a location label. It pauses globe motion while idle, failed, inactive or using Reduce Motion. VPN routing and protocol helpers are unchanged.

The optional eight-second motion demonstration is a local SwiftUI render of the real power core / traffic graph with synthetic display data. It is not a Gemini-generated video, live connection or recording of user data.

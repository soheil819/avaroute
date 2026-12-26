import AppKit
import SwiftUI

enum AvaLayoutTheme: String, CaseIterable, Identifiable, Sendable {
    case neon
    case atlas
    case glass
    var id: String { rawValue }
}

enum AvaColorScheme: String, CaseIterable, Identifiable, Sendable {
    case teal, blue, mint, amber, coral, rose, violet, ice
    var id: String { rawValue }
    var nameEn: String {
        switch self {
        case .teal: "Teal"
        case .blue: "Blue"
        case .mint: "Mint"
        case .amber: "Amber"
        case .coral: "Coral"
        case .rose: "Rose"
        case .violet: "Violet"
        case .ice: "Ice"
        }
    }
    var nameFa: String {
        switch self {
        case .teal: "فیروزه‌ای"
        case .blue: "آبی"
        case .mint: "سبز نعنایی"
        case .amber: "کهربایی"
        case .coral: "مرجانی"
        case .rose: "رز"
        case .violet: "بنفش"
        case .ice: "یخی"
        }
    }
}

struct AvaRGB: Equatable, Sendable {
    let r: Double
    let g: Double
    let b: Double

    init(_ hex: UInt32) {
        r = Double((hex >> 16) & 0xff) / 255.0
        g = Double((hex >> 8) & 0xff) / 255.0
        b = Double(hex & 0xff) / 255.0
    }

    init(r: Double, g: Double, b: Double) {
        self.r = min(1, max(0, r))
        self.g = min(1, max(0, g))
        self.b = min(1, max(0, b))
    }

    var color: Color { Color(red: r, green: g, blue: b) }
    func opacity(_ alpha: Double) -> Color { color.opacity(alpha) }

    var hexString: String {
        let ri = Int((r * 255.0).rounded())
        let gi = Int((g * 255.0).rounded())
        let bi = Int((b * 255.0).rounded())
        return String(format: "#%02x%02x%02x", ri, gi, bi)
    }

    func mixed(with other: AvaRGB, amount: Double) -> AvaRGB {
        let t = min(1, max(0, amount))
        return AvaRGB(
            r: r + (other.r - r) * t,
            g: g + (other.g - g) * t,
            b: b + (other.b - b) * t
        )
    }

    var relativeLuminance: Double {
        func linear(_ c: Double) -> Double {
            c <= 0.04045 ? c / 12.92 : pow((c + 0.055) / 1.055, 2.4)
        }
        return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b)
    }

    static func contrast(_ a: AvaRGB, _ b: AvaRGB) -> Double {
        let x = a.relativeLuminance
        let y = b.relativeLuminance
        return (max(x, y) + 0.05) / (min(x, y) + 0.05)
    }

    static func atlasAction(primary: AvaRGB, against: AvaRGB) -> AvaRGB {
        let black = AvaRGB(0x000000)
        let white = AvaRGB(0xffffff)
        var darkness = 0.0
        while darkness <= 0.8001 {
            let candidate = primary.mixed(with: black, amount: darkness)
            if contrast(candidate, against) >= 4.5 && contrast(candidate, white) >= 4.5 {
                return candidate
            }
            darkness += 0.04
        }
        return primary.mixed(with: black, amount: 0.8)
    }
}

struct AvaSchemePreset: Equatable, Sendable {
    let scheme: AvaColorScheme
    let primary: AvaRGB
    let secondary: AvaRGB
    let soft: AvaRGB
    let border: AvaRGB
    let highlight: AvaRGB
    let page: AvaRGB
    let pageMid: AvaRGB
    let sidebar: AvaRGB
    let panel: AvaRGB
    let panelAlt: AvaRGB
    let panelRaised: AvaRGB
    let field: AvaRGB
    let line: AvaRGB

    static func preset(for scheme: AvaColorScheme) -> AvaSchemePreset {
        switch scheme {
        case .teal:
            return AvaSchemePreset(
                scheme: .teal, primary: AvaRGB(0x0fae9e), secondary: AvaRGB(0x23ddc6),
                soft: AvaRGB(0x10332f), border: AvaRGB(0x1f675d), highlight: AvaRGB(0x88f1dd),
                page: AvaRGB(0x07100f), pageMid: AvaRGB(0x0a1917), sidebar: AvaRGB(0x071310),
                panel: AvaRGB(0x0d1c1a), panelAlt: AvaRGB(0x10221f), panelRaised: AvaRGB(0x142a26),
                field: AvaRGB(0x091715), line: AvaRGB(0x193b37)
            )
        case .blue:
            return AvaSchemePreset(
                scheme: .blue, primary: AvaRGB(0x4d91ff), secondary: AvaRGB(0x73b6ff),
                soft: AvaRGB(0x142d4d), border: AvaRGB(0x315b8e), highlight: AvaRGB(0xa8d1ff),
                page: AvaRGB(0x080e18), pageMid: AvaRGB(0x0d1728), sidebar: AvaRGB(0x070e19),
                panel: AvaRGB(0x0e1927), panelAlt: AvaRGB(0x122033), panelRaised: AvaRGB(0x172944),
                field: AvaRGB(0x0a1422), line: AvaRGB(0x263951)
            )
        case .mint:
            return AvaSchemePreset(
                scheme: .mint, primary: AvaRGB(0x30b779), secondary: AvaRGB(0x72dfa8),
                soft: AvaRGB(0x143528), border: AvaRGB(0x2f704f), highlight: AvaRGB(0xa3e7bf),
                page: AvaRGB(0x08120d), pageMid: AvaRGB(0x0b1a12), sidebar: AvaRGB(0x08140e),
                panel: AvaRGB(0x0e1d14), panelAlt: AvaRGB(0x12251a), panelRaised: AvaRGB(0x193323),
                field: AvaRGB(0x0a1710), line: AvaRGB(0x214132)
            )
        case .amber:
            return AvaSchemePreset(
                scheme: .amber, primary: AvaRGB(0xd79825), secondary: AvaRGB(0xf2bd55),
                soft: AvaRGB(0x38290f), border: AvaRGB(0x806021), highlight: AvaRGB(0xf7d58b),
                page: AvaRGB(0x151108), pageMid: AvaRGB(0x20170a), sidebar: AvaRGB(0x171207),
                panel: AvaRGB(0x21190b), panelAlt: AvaRGB(0x29200e), panelRaised: AvaRGB(0x38290f),
                field: AvaRGB(0x191407), line: AvaRGB(0x493815)
            )
        case .coral:
            return AvaSchemePreset(
                scheme: .coral, primary: AvaRGB(0xd56450), secondary: AvaRGB(0xf58d78),
                soft: AvaRGB(0x3b211e), border: AvaRGB(0x7b453c), highlight: AvaRGB(0xffb2a3),
                page: AvaRGB(0x160d0c), pageMid: AvaRGB(0x21110f), sidebar: AvaRGB(0x170c0b),
                panel: AvaRGB(0x211412), panelAlt: AvaRGB(0x2b1916), panelRaised: AvaRGB(0x39211d),
                field: AvaRGB(0x190f0d), line: AvaRGB(0x4b2b28)
            )
        case .rose:
            return AvaSchemePreset(
                scheme: .rose, primary: AvaRGB(0xef668f), secondary: AvaRGB(0xff9bb7),
                soft: AvaRGB(0x3b1d2d), border: AvaRGB(0x85445f), highlight: AvaRGB(0xffb0cb),
                page: AvaRGB(0x160a11), pageMid: AvaRGB(0x200d17), sidebar: AvaRGB(0x150913),
                panel: AvaRGB(0x20111a), panelAlt: AvaRGB(0x2a1522), panelRaised: AvaRGB(0x3b1d2d),
                field: AvaRGB(0x180c14), line: AvaRGB(0x4b2637)
            )
        case .violet:
            return AvaSchemePreset(
                scheme: .violet, primary: AvaRGB(0x9675f4), secondary: AvaRGB(0xb8a3ff),
                soft: AvaRGB(0x271d43), border: AvaRGB(0x5d4b93), highlight: AvaRGB(0xd2c3ff),
                page: AvaRGB(0x100c1a), pageMid: AvaRGB(0x19102a), sidebar: AvaRGB(0x100b1b),
                panel: AvaRGB(0x191326), panelAlt: AvaRGB(0x211a32), panelRaised: AvaRGB(0x271d43),
                field: AvaRGB(0x110d1c), line: AvaRGB(0x392c58)
            )
        case .ice:
            return AvaSchemePreset(
                scheme: .ice, primary: AvaRGB(0x36a8ca), secondary: AvaRGB(0x65d0e5),
                soft: AvaRGB(0x12303b), border: AvaRGB(0x26586b), highlight: AvaRGB(0x8edfeb),
                page: AvaRGB(0x081219), pageMid: AvaRGB(0x0c1b25), sidebar: AvaRGB(0x07141b),
                panel: AvaRGB(0x0e1c25), panelAlt: AvaRGB(0x122632), panelRaised: AvaRGB(0x12303b),
                field: AvaRGB(0x09151c), line: AvaRGB(0x20404b)
            )
        }
    }
}

struct AvaHomeVisual: Equatable, Sendable {
    let dashboardBg: AvaRGB
    let dashboardShade: AvaRGB
    let cardSurface: AvaRGB
    let serverSurface: AvaRGB
    let cardBorder: AvaRGB
    let metaSurface: AvaRGB
    let badgeSurface: AvaRGB
    let gridStroke: AvaRGB
    let connectedColor: AvaRGB
    let connectingColor: AvaRGB
    let failedColor: AvaRGB
    let uploadColor: AvaRGB
    let downPoint: AvaRGB
    let upPoint: AvaRGB
    let mapLandDot: AvaRGB
    let mapLandDotDim: AvaRGB
    let mapMarker: AvaRGB
    let mapShade: AvaRGB
    let orbHaloInnerConnected: AvaRGB
    let orbHaloInnerDisconnected: AvaRGB
    let orbHaloOuterConnected: AvaRGB
    let orbHaloOuterDisconnected: AvaRGB
    let orbBodyConnected: [AvaRGB]
    let orbBodyDisconnected: [AvaRGB]
    let orbRimStart: AvaRGB
    let orbRimMid: AvaRGB
    let orbRimEndConnected: AvaRGB
    let orbRimEndDisconnected: AvaRGB
    let orbGridConnected: AvaRGB
    let orbGridDisconnected: AvaRGB
    let orbLandConnected: AvaRGB
    let orbLandDisconnected: AvaRGB
    let orbPowerStartConnected: AvaRGB
    let orbPowerStartDisconnected: AvaRGB
    let orbPowerEnd: AvaRGB
    let orbPowerIcon: AvaRGB
    let orbSatellitePanel: AvaRGB
    let orbSatelliteBody: AvaRGB
    let orbSatelliteTints: [AvaRGB]
    let orbPinFill: AvaRGB
    let orbPinCore: AvaRGB
}

struct AvaThemePalette: Equatable, Sendable {
    let layout: AvaLayoutTheme
    let colorScheme: AvaColorScheme
    let isNeon: Bool
    var isGlass: Bool { layout == .glass }
    var isDark: Bool { layout != .atlas }
    let pageRGB: AvaRGB
    let panelRGB: AvaRGB
    let panelAltRGB: AvaRGB
    let raisedRGB: AvaRGB
    let navRGB: AvaRGB
    let lineRGB: AvaRGB
    let inkRGB: AvaRGB
    let mutedRGB: AvaRGB
    let accentRGB: AvaRGB
    let accentSoftRGB: AvaRGB
    let actionInkRGB: AvaRGB
    let successRGB: AvaRGB
    let dangerRGB: AvaRGB
    let dangerSoftRGB: AvaRGB
    let homeVisual: AvaHomeVisual

    var page: Color { pageRGB.color }
    var panel: Color { panelRGB.color }
    var panelAlt: Color { panelAltRGB.color }
    var raised: Color { raisedRGB.color }
    var nav: Color { navRGB.color }
    var line: Color { lineRGB.color }
    var ink: Color { inkRGB.color }
    var muted: Color { mutedRGB.color }
    var accent: Color { accentRGB.color }
    var accentSoft: Color { accentSoftRGB.color }
    var actionInk: Color { actionInkRGB.color }
    var success: Color { successRGB.color }
    var danger: Color { dangerRGB.color }
    var dangerSoft: Color { dangerSoftRGB.color }

    static func resolve(layout: AvaLayoutTheme, colorScheme: AvaColorScheme) -> AvaThemePalette {
        let preset = AvaSchemePreset.preset(for: colorScheme)
        let white = AvaRGB(0xffffff)

        if layout == .atlas {
            let page = AvaRGB(0xeeeee7)
            let panel = AvaRGB(0xf5f4ed)
            let panelAlt = AvaRGB(0xf0efe8)
            let raised = AvaRGB(0xe5e4db)
            let nav = AvaRGB(0xe5e5dc)
            let line = AvaRGB(0xc9cabe)
            let ink = AvaRGB(0x1b201d)
            let muted = AvaRGB(0x5d6256)
            let success = AvaRGB(0x41634d)
            let danger = AvaRGB(0x914b40)
            let dangerSoft = AvaRGB(0xf1e7e3)
            let soft = panel.mixed(with: preset.primary, amount: 0.12)
            let accent = AvaRGB.atlasAction(primary: preset.primary, against: soft)

            let hv = AvaHomeVisual(
                dashboardBg: page,
                dashboardShade: soft,
                cardSurface: panel,
                serverSurface: panel,
                cardBorder: line,
                metaSurface: panel,
                badgeSurface: panelAlt,
                gridStroke: muted,
                connectedColor: success,
                connectingColor: accent,
                failedColor: danger,
                uploadColor: AvaRGB(0x9a6728),
                downPoint: success,
                upPoint: AvaRGB(0x9a6728),
                mapLandDot: accent,
                mapLandDotDim: muted,
                mapMarker: accent,
                mapShade: page,
                orbHaloInnerConnected: accent,
                orbHaloInnerDisconnected: accent,
                orbHaloOuterConnected: muted,
                orbHaloOuterDisconnected: muted,
                orbBodyConnected: [AvaRGB(0xfbfcf4), AvaRGB(0xdde8df), AvaRGB(0xb4c5b8)],
                orbBodyDisconnected: [AvaRGB(0xfbfcf4), AvaRGB(0xe4e7df), AvaRGB(0xb4c5b8)],
                orbRimStart: AvaRGB(0xf6f7ee),
                orbRimMid: accent,
                orbRimEndConnected: accent,
                orbRimEndDisconnected: accent,
                orbGridConnected: accent,
                orbGridDisconnected: accent,
                orbLandConnected: accent,
                orbLandDisconnected: AvaRGB(0x263a32),
                orbPowerStartConnected: accent,
                orbPowerStartDisconnected: AvaRGB(0x3e5249),
                orbPowerEnd: AvaRGB(0x263a32),
                orbPowerIcon: AvaRGB(0xe9fffb),
                orbSatellitePanel: AvaRGB(0x2b3831),
                orbSatelliteBody: AvaRGB(0x394a40),
                orbSatelliteTints: [accent, AvaRGB(0x6d8274), AvaRGB(0x8ea395)],
                orbPinFill: accent,
                orbPinCore: AvaRGB(0xfbfff8)
            )
            return AvaThemePalette(
                layout: .atlas,
                colorScheme: colorScheme,
                isNeon: false,
                pageRGB: page,
                panelRGB: panel,
                panelAltRGB: panelAlt,
                raisedRGB: raised,
                navRGB: nav,
                lineRGB: line,
                inkRGB: ink,
                mutedRGB: muted,
                accentRGB: accent,
                accentSoftRGB: soft,
                actionInkRGB: white,
                successRGB: success,
                dangerRGB: danger,
                dangerSoftRGB: dangerSoft,
                homeVisual: hv
            )
        }

        // Match the Android client's third theme: smoked slate tinted by the selected palette.
        if layout == .glass {
            let page = AvaRGB(0x090e14).mixed(with: preset.page, amount: 0.28)
            let shade = AvaRGB(0x101924).mixed(with: preset.pageMid, amount: 0.32)
            let panel = AvaRGB(0x141d27).mixed(with: preset.panel, amount: 0.24)
            let panelAlt = AvaRGB(0x19232f).mixed(with: preset.panelAlt, amount: 0.24)
            let raised = AvaRGB(0x212e3d).mixed(with: preset.panelRaised, amount: 0.24)
            let nav = AvaRGB(0x0c121a).mixed(with: preset.sidebar, amount: 0.26)
            let line = AvaRGB(0x2c3b4c).mixed(with: preset.border, amount: 0.24)
            let soft = AvaRGB(0x162934).mixed(with: preset.soft, amount: 0.42)
            let accent = colorScheme == .teal ? AvaRGB(0x2ce0ca) : preset.secondary
            let ink = AvaRGB(0xf2f6fa).mixed(with: preset.highlight, amount: 0.08)
            let muted = AvaRGB(0xa6b3c2).mixed(with: preset.highlight, amount: 0.08)
            let upload = (colorScheme == .teal || colorScheme == .mint)
                ? AvaRGB(0x93a5ff) : preset.highlight.mixed(with: white, amount: 0.14)
            let edge = AvaRGB(0xe4effa).mixed(with: preset.highlight, amount: 0.18)
            let success = AvaRGB(0x4ade9f), danger = AvaRGB(0xff9b9b)
            let hv = AvaHomeVisual(
                dashboardBg: page, dashboardShade: shade,
                cardSurface: panel, serverSurface: panelAlt, cardBorder: edge,
                metaSurface: panelAlt, badgeSurface: soft,
                gridStroke: AvaRGB(0x4c6075).mixed(with: preset.border, amount: 0.30),
                connectedColor: success, connectingColor: accent, failedColor: danger,
                uploadColor: upload, downPoint: AvaRGB(0xaafbe2),
                upPoint: upload.mixed(with: white, amount: 0.28),
                mapLandDot: preset.secondary.mixed(with: AvaRGB(0x8fb3d4), amount: 0.32),
                mapLandDotDim: AvaRGB(0x41566c).mixed(with: preset.border, amount: 0.28),
                mapMarker: accent, mapShade: page,
                orbHaloInnerConnected: preset.highlight.mixed(with: AvaRGB(0xe6f5ff), amount: 0.32),
                orbHaloInnerDisconnected: AvaRGB(0x6a859e).mixed(with: preset.border, amount: 0.30),
                orbHaloOuterConnected: preset.primary.mixed(with: AvaRGB(0x5d84a6), amount: 0.25),
                orbHaloOuterDisconnected: AvaRGB(0x3a5064).mixed(with: preset.border, amount: 0.25),
                orbBodyConnected: [preset.highlight.mixed(with: white, amount: 0.45), preset.primary.mixed(with: AvaRGB(0x4e7c9b), amount: 0.22), soft, panel, page],
                orbBodyDisconnected: [AvaRGB(0x7b94ac).mixed(with: preset.secondary, amount: 0.28), AvaRGB(0x3f5569).mixed(with: preset.border, amount: 0.28), panelAlt, panel, page],
                orbRimStart: white.mixed(with: preset.highlight, amount: 0.25),
                orbRimMid: preset.secondary.mixed(with: AvaRGB(0xa8c7e0), amount: 0.28),
                orbRimEndConnected: preset.highlight.mixed(with: AvaRGB(0xd4eeff), amount: 0.30),
                orbRimEndDisconnected: AvaRGB(0x667e94).mixed(with: preset.border, amount: 0.28),
                orbGridConnected: preset.highlight.mixed(with: AvaRGB(0xdceeff), amount: 0.30),
                orbGridDisconnected: AvaRGB(0x8da6bd).mixed(with: preset.secondary, amount: 0.25),
                orbLandConnected: preset.highlight.mixed(with: white, amount: 0.26),
                orbLandDisconnected: AvaRGB(0x9ab4cb).mixed(with: preset.highlight, amount: 0.24),
                orbPowerStartConnected: preset.primary.mixed(with: AvaRGB(0x355f7d), amount: 0.16),
                orbPowerStartDisconnected: AvaRGB(0x34485c).mixed(with: preset.border, amount: 0.28),
                orbPowerEnd: panel, orbPowerIcon: preset.highlight.mixed(with: white, amount: 0.76),
                orbSatellitePanel: panel, orbSatelliteBody: raised,
                orbSatelliteTints: [preset.highlight.mixed(with: AvaRGB(0xe8f5ff), amount: 0.28), accent, AvaRGB(0xd6ecff).mixed(with: preset.highlight, amount: 0.40)],
                orbPinFill: preset.highlight.mixed(with: white, amount: 0.25), orbPinCore: soft
            )
            return AvaThemePalette(
                layout: .glass, colorScheme: colorScheme, isNeon: false,
                pageRGB: page, panelRGB: panel, panelAltRGB: panelAlt, raisedRGB: raised,
                navRGB: nav, lineRGB: line, inkRGB: ink, mutedRGB: muted,
                accentRGB: accent, accentSoftRGB: soft, actionInkRGB: page,
                successRGB: success, dangerRGB: danger, dangerSoftRGB: AvaRGB(0x2d1a21),
                homeVisual: hv
            )
        }

        let reference = colorScheme == .teal
        let page = reference ? AvaRGB(0x070e0e) : preset.page
        let panel = reference ? AvaRGB(0x141e22) : preset.panel
        let panelAlt = reference ? AvaRGB(0x111b1d) : preset.panelAlt
        let raised = reference ? AvaRGB(0x1a292d) : preset.panelRaised
        let nav = reference ? AvaRGB(0x091313) : preset.sidebar
        let line = reference ? AvaRGB(0x26373b) : preset.line
        let ink = AvaRGB(0xf1f8f6)
        let muted = AvaRGB(0x9bb0b3)
        let accent = reference ? AvaRGB(0x1ed7b5) : preset.secondary
        let accentSoft = reference ? AvaRGB(0x0d2b2a) : preset.soft
        let success = AvaRGB(0x34d399)
        let danger = AvaRGB(0xff9b9b)
        let dangerSoft = AvaRGB(0x29191e)
        let upload = (colorScheme == .teal || colorScheme == .mint) ? AvaRGB(0x818cf8) : preset.secondary

        let hv = AvaHomeVisual(
            dashboardBg: page,
            dashboardShade: preset.pageMid,
            cardSurface: panel,
            serverSurface: panelAlt,
            cardBorder: preset.border,
            metaSurface: panel,
            badgeSurface: preset.secondary,
            gridStroke: preset.border,
            connectedColor: success,
            connectingColor: accent,
            failedColor: danger,
            uploadColor: upload,
            downPoint: AvaRGB(0xa0fbe0),
            upPoint: upload.mixed(with: white, amount: 0.30),
            mapLandDot: preset.secondary.mixed(with: preset.border, amount: 0.22),
            mapLandDotDim: preset.border.mixed(with: raised, amount: 0.35),
            mapMarker: preset.secondary,
            mapShade: page,
            orbHaloInnerConnected: preset.highlight,
            orbHaloInnerDisconnected: preset.secondary.mixed(with: preset.border, amount: 0.35),
            orbHaloOuterConnected: preset.primary,
            orbHaloOuterDisconnected: preset.border,
            orbBodyConnected: [preset.highlight.mixed(with: white, amount: 0.28), preset.primary, page],
            orbBodyDisconnected: [preset.secondary.mixed(with: raised, amount: 0.45), preset.border.mixed(with: panel, amount: 0.45), page],
            orbRimStart: preset.highlight.mixed(with: white, amount: 0.55),
            orbRimMid: preset.secondary,
            orbRimEndConnected: preset.highlight,
            orbRimEndDisconnected: preset.border,
            orbGridConnected: preset.highlight,
            orbGridDisconnected: preset.secondary,
            orbLandConnected: preset.highlight.mixed(with: white, amount: 0.18),
            orbLandDisconnected: preset.secondary.mixed(with: preset.highlight, amount: 0.25),
            orbPowerStartConnected: preset.primary,
            orbPowerStartDisconnected: preset.border,
            orbPowerEnd: panel,
            orbPowerIcon: preset.highlight.mixed(with: white, amount: 0.72),
            orbSatellitePanel: panel,
            orbSatelliteBody: raised,
            orbSatelliteTints: [preset.highlight, preset.secondary, preset.highlight.mixed(with: white, amount: 0.35)],
            orbPinFill: preset.highlight,
            orbPinCore: preset.soft
        )

        return AvaThemePalette(
            layout: .neon,
            colorScheme: colorScheme,
            isNeon: true,
            pageRGB: page,
            panelRGB: panel,
            panelAltRGB: panelAlt,
            raisedRGB: raised,
            navRGB: nav,
            lineRGB: line,
            inkRGB: ink,
            mutedRGB: muted,
            accentRGB: accent,
            accentSoftRGB: accentSoft,
            actionInkRGB: preset.page,
            successRGB: success,
            dangerRGB: danger,
            dangerSoftRGB: dangerSoft,
            homeVisual: hv
        )
    }

    @ViewBuilder
    func panelBackground(_ fill: Color? = nil, radius: CGFloat = 16, borderColor: Color? = nil, borderOpacity: Double? = nil) -> some View {
        if isGlass {
            AvaGlassPanelSurface(
                fill: fill ?? panel, radius: radius,
                border: borderColor ?? homeVisual.cardBorder.opacity(borderOpacity ?? 0.16))
        } else {
            let surface = fill ?? (isNeon ? panelRGB.opacity(0.90) : panel)
            let stroke = borderColor ?? (isNeon ? homeVisual.cardBorder.opacity(borderOpacity ?? 0.46) : line.opacity(borderOpacity ?? 0.95))
            RoundedRectangle(cornerRadius: radius, style: .continuous)
                .fill(surface)
                .overlay(
                    RoundedRectangle(cornerRadius: radius, style: .continuous)
                        .strokeBorder(stroke, lineWidth: 1)
                )
        }
    }
}

private struct AvaGlassPanelSurface: View {
    @Environment(\.accessibilityReduceTransparency) private var reducedTransparency
    let fill: Color
    let radius: CGFloat
    let border: Color
    var body: some View {
        let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
        ZStack {
            if reducedTransparency {
                shape.fill(fill)
            } else {
                shape.fill(.ultraThinMaterial)
                shape.fill(fill.opacity(0.84))
            }
        }
        .overlay {
            shape.strokeBorder(border, lineWidth: 1)
            if !reducedTransparency {
                shape.strokeBorder(LinearGradient(
                    colors: [Color.white.opacity(0.15), .clear],
                    startPoint: .top, endPoint: .center), lineWidth: 1)
            }
        }
    }
}

enum Neon {
    static func image(_ name: String) -> NSImage? {
        Bundle.main.url(forResource: name, withExtension: "png").flatMap(NSImage.init(contentsOf:))
    }
}

struct EarthPlace: Decodable, Equatable {
    let x, y: Double
    let en, fa: String
    init(from decoder: Decoder) throws {
        var c = try decoder.unkeyedContainer()
        x = try c.decode(Double.self); y = try c.decode(Double.self)
        en = try c.decode(String.self); fa = try c.decode(String.self)
    }
}

enum EarthAssets {
    private struct Map: Decodable {
        let paths: [String]
        let places: [String: EarthPlace]
    }
    private static let map: Map? = Bundle.main.url(forResource: "ava-world-110m", withExtension: "json")
        .flatMap { try? Data(contentsOf: $0) }.flatMap { try? JSONDecoder().decode(Map.self, from: $0) }
    static let places = map?.places ?? [:]
    static let land: Path = {
        var path = Path()
        for item in map?.paths ?? [] {
            for ring in item.split(separator: "Z") {
                let pairs = ring.dropFirst().split(separator: "L")
                for (i, pair) in pairs.enumerated() {
                    let xy = pair.split(separator: ",").compactMap { Double($0) }
                    guard xy.count == 2 else { continue }
                    let p = CGPoint(x: xy[0], y: xy[1])
                    if i == 0 { path.move(to: p) } else { path.addLine(to: p) }
                }
                path.closeSubpath()
            }
        }
        return path
    }()
    static let samples: [SIMD3<Double>] = {
        guard let url = Bundle.main.url(forResource: "ava-globe-samples", withExtension: "bin"),
              let data = try? Data(contentsOf: url), data.count.isMultiple(of: 2) else { return [] }
        let bytes = Array(data)
        return stride(from: 0, to: bytes.count, by: 2).map { i in
            let row = Int(bytes[i + 1])
            let lon = Double(Int(bytes[i]) * 2 + row % 2 - 180) * .pi / 180
            let lat = Double(90 - row * 2) * .pi / 180
            return SIMD3(sin(lon) * cos(lat), sin(lat), cos(lon) * cos(lat))
        }
    }()
    static func country(in label: String) -> String? {
        let letters = label.unicodeScalars.map(\.value)
        var codes = Set<String>()
        var i = 0
        while i + 1 < letters.count {
            let a = letters[i], b = letters[i + 1]
            let regional: ClosedRange<UInt32> = 0x1f1e6...0x1f1ff
            if regional.contains(a), regional.contains(b),
               let x = UnicodeScalar(a - 0x1f1e6 + 65), let y = UnicodeScalar(b - 0x1f1e6 + 65) {
                codes.insert(String(x) + String(y)); i += 1
            }
            i += 1
        }
        guard codes.count == 1, let code = codes.first, places[code] != nil else { return nil }
        return code
    }
    static func flag(_ code: String) -> String {
        String(String.UnicodeScalarView(code.unicodeScalars.compactMap { UnicodeScalar($0.value + 0x1f1e6 - 65) }))
    }
}

struct DotWorld: View, Animatable {
    let country: String?
    let palette: AvaThemePalette
    var x: Double
    var y: Double
    var extent: Double
    var animatableData: AnimatablePair<AnimatablePair<Double, Double>, Double> {
        get { .init(.init(x, y), extent) }
        set { x = newValue.first.first; y = newValue.first.second; extent = newValue.second }
    }
    init(country: String?, palette: AvaThemePalette) {
        self.country = country
        self.palette = palette
        let place = country.flatMap { EarthAssets.places[$0] }
        x = place?.x ?? (49.58319 + 180) * 2
        y = place?.y ?? (90 - 37.28077) * 2
        extent = place == nil ? 238 : 147
    }
    var body: some View {
        let hv = palette.homeVisual
        Canvas { ctx, size in
            guard size.width > 0, size.height > 0 else { return }
            let scale = max(0.1, size.width / extent)
            let tx = size.width * (country == nil ? 0.5 : 0.63) - x * scale
            let ty = size.height * 0.52 - y * scale
            let transform = CGAffineTransform(a: scale, b: 0, c: 0, d: scale, tx: tx, ty: ty)
            let land = EarthAssets.land.applying(transform)
            var tile = ctx
            tile.clip(to: land, style: FillStyle(eoFill: true))
            let step = 6.0
            var dots = Path()
            for px in stride(from: 2.0, to: size.width, by: step) {
                for py in stride(from: 2.0, to: size.height, by: step) {
                    dots.addRoundedRect(
                        in: CGRect(x: px, y: py, width: 2.6, height: 2.6),
                        cornerSize: CGSize(width: 0.85, height: 0.85)
                    )
                }
            }
            let dotColors: [Color] = palette.isDark
                ? [hv.mapLandDotDim.opacity(0.30), hv.mapLandDot.opacity(0.46), hv.mapLandDotDim.opacity(0.24)]
                : [hv.mapLandDotDim.opacity(0.22), hv.mapLandDot.opacity(0.36), hv.mapLandDotDim.opacity(0.18)]
            tile.fill(
                dots,
                with: .linearGradient(
                    .init(colors: dotColors),
                    startPoint: .zero,
                    endPoint: CGPoint(x: size.width, y: size.height)
                )
            )
            if country != nil {
                let pin = CGPoint(x: x * scale + tx, y: y * scale + ty)
                let glow = Path(ellipseIn: CGRect(x: pin.x - 34, y: pin.y - 34, width: 68, height: 68))
                ctx.fill(
                    glow,
                    with: .radialGradient(
                        .init(colors: [hv.mapMarker.opacity(palette.isDark ? 0.44 : 0.28), hv.mapMarker.opacity(0.14), .clear]),
                        center: pin,
                        startRadius: 2,
                        endRadius: 34
                    )
                )
                let halo = Path(ellipseIn: CGRect(x: pin.x - 24, y: pin.y - 24, width: 48, height: 48))
                ctx.stroke(halo, with: .color(hv.mapMarker.opacity(palette.isDark ? 0.65 : 0.55)), style: .init(lineWidth: 1.2, dash: [4, 4]))
                let dotRect = CGRect(x: pin.x - 5.5, y: pin.y - 5.5, width: 11, height: 11)
                ctx.fill(Path(ellipseIn: dotRect), with: .color(hv.mapMarker.color))
                ctx.stroke(Path(ellipseIn: dotRect), with: .color(.white.opacity(0.92)), lineWidth: 1.6)
            }
        }
        .background(hv.mapShade.color)
        .overlay(
            LinearGradient(
                colors: [
                    hv.mapShade.opacity(palette.isDark ? 0.62 : 0.45),
                    .clear,
                    .clear,
                    hv.mapShade.opacity(palette.isDark ? 0.68 : 0.50)
                ],
                startPoint: .top,
                endPoint: .bottom
            )
        )
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }
}

/// Shared by the real dashboard and the offline motion preview.
struct AvaEarthPowerCore: View {
    let diameter: CGFloat
    let active: Bool
    var connecting = false
    var failed = false
    var located = false
    let palette: AvaThemePalette
    var previewTime: Double? = nil
    var previewLockElapsed: Double? = nil

    var body: some View {
        let hv = palette.homeVisual
        let lit = active || connecting
        let powerSize = diameter * 0.255
        return ZStack {
            RotatingEarth(active: active, connecting: connecting, failed: failed, located: located,
                          palette: palette, previewTime: previewTime, previewLockElapsed: previewLockElapsed)
            Circle()
                .fill(LinearGradient(
                    colors: [(lit ? hv.orbPowerStartConnected : hv.orbPowerStartDisconnected).color,
                             hv.orbPowerEnd.color],
                    startPoint: .topLeading, endPoint: .bottomTrailing))
                .overlay(Circle().strokeBorder(LinearGradient(
                    colors: [hv.orbRimStart.opacity(lit ? 0.90 : 0.55), hv.orbRimMid.opacity(0.45)],
                    startPoint: .topLeading, endPoint: .bottomTrailing), lineWidth: 1.15))
                .frame(width: powerSize, height: powerSize)
            Image(systemName: "power")
                .font(.system(size: max(21, powerSize * 0.47), weight: .semibold))
                .foregroundStyle(connecting ? hv.connectingColor.color : hv.orbPowerIcon.color)
        }
        .frame(width: diameter, height: diameter)
        .accessibilityHidden(true)
    }
}

struct RotatingEarth: View {
    let active: Bool
    var connecting: Bool = false
    var failed: Bool = false
    var located: Bool = false
    let palette: AvaThemePalette
    var previewTime: Double? = nil
    var previewLockElapsed: Double? = nil
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.scenePhase) private var scenePhase
    @State private var anchor = Date()
    @State private var lockAt: Date?

    var body: some View {
        let paused = reduceMotion || scenePhase != .active || (!active && !connecting) || previewTime != nil
        TimelineView(.animation(minimumInterval: 1.0 / 30, paused: paused)) { frame in
            let t = reduceMotion || (!active && !connecting) ? 0 : previewTime ?? max(0, frame.date.timeIntervalSince(anchor))
            let lock = reduceMotion ? nil : previewLockElapsed ?? lockAt.map { frame.date.timeIntervalSince($0) }
            Canvas { raw, size in
                let diameter = min(size.width, size.height), scale = diameter / 240
                guard scale > 0 else { return }
                var ctx = raw
                ctx.translateBy(x: (size.width - diameter) / 2, y: (size.height - diameter) / 2)
                ctx.scaleBy(x: scale, y: scale)
                paint(ctx, t, lock: lock)
            }
        }
        .onChange(of: active) { isActive in lockAt = isActive ? Date() : nil }
        .accessibilityHidden(true)
    }

    private func oval(_ x: Double, _ y: Double, _ rx: Double, _ ry: Double) -> Path {
        Path(ellipseIn: CGRect(x: x - rx, y: y - ry, width: rx * 2, height: ry * 2))
    }

    private func paint(_ ctx: GraphicsContext, _ t: Double, lock: Double?) {
        let hv = palette.homeVisual
        let lit = active || connecting
        let center = CGPoint(x: 120, y: 120), r = 84.0

        // State ring (matches Android OrbStateRing: green connected, accent connecting, red failed)
        if connecting || active || failed {
            let ringColor = failed ? hv.failedColor.color : connecting ? hv.connectingColor.color : hv.connectedColor.color
            let ringRadius = 104.0
            let ringRect = CGRect(x: center.x - ringRadius, y: center.y - ringRadius, width: ringRadius * 2, height: ringRadius * 2)
            if connecting {
                ctx.stroke(Path(ellipseIn: ringRect), with: .color(ringColor.opacity(0.18)), lineWidth: 1.6)
                var arc = Path()
                let baseDeg = reduceMotion ? -90.0 : (t.truncatingRemainder(dividingBy: 1.10) / 1.10) * 360.0 - 90.0
                if reduceMotion {
                    ctx.stroke(Path(ellipseIn: ringRect), with: .color(ringColor), style: .init(lineWidth: 2.3, lineCap: .round, dash: [10, 8]))
                } else {
                    arc.addArc(center: center, radius: ringRadius, startAngle: .degrees(baseDeg), endAngle: .degrees(baseDeg + 78), clockwise: false)
                    ctx.stroke(arc, with: .color(ringColor), style: .init(lineWidth: 2.4, lineCap: .round))
                }
            } else {
                let opacity = failed ? (palette.isDark ? 0.68 : 0.75) : (palette.isDark ? 0.36 : 0.44)
                let style = StrokeStyle(lineWidth: failed ? 2.0 : 1.5, dash: failed ? [6, 6] : [])
                ctx.stroke(Path(ellipseIn: ringRect), with: .color(ringColor.opacity(opacity)), style: style)
            }
        }

        if active, let lock, lock >= 0, lock < 0.42 {
            let progress = 1 - pow(1 - lock / 0.42, 3)
            ctx.stroke(oval(120, 120, 84 + 29 * progress, 84 + 29 * progress),
                       with: .color(hv.connectedColor.opacity(0.34 * (1 - progress))),
                       lineWidth: 1.5)
        }

        // Ambient halo driven by active Neon/Atlas palette
        let haloInner = lit ? hv.orbHaloInnerConnected : hv.orbHaloInnerDisconnected
        let haloOuter = lit ? hv.orbHaloOuterConnected : hv.orbHaloOuterDisconnected
        let pulse = (lit && !reduceMotion) ? (0.86 + 0.14 * sin(t * (connecting ? 3.1 : 1.18))) : (lit ? 0.92 : 0.60)
        ctx.fill(
            oval(120, 120, 118, 118),
            with: .radialGradient(
                .init(colors: [
                    haloInner.opacity((palette.isDark ? 0.20 : 0.09) * pulse),
                    haloOuter.opacity((palette.isDark ? 0.34 : 0.15) * pulse),
                    haloOuter.opacity((palette.isDark ? 0.14 : 0.06) * pulse),
                    .clear
                ]),
                center: center,
                startRadius: 42,
                endRadius: 118
            )
        )

        flights(ctx, t, lit: lit, front: false)

        let globe = oval(120, 120, r, r)
        let bodyStops = (lit ? hv.orbBodyConnected : hv.orbBodyDisconnected).map(\.color)
        ctx.fill(
            globe,
            with: .radialGradient(.init(colors: bodyStops), center: CGPoint(x: 88, y: 68), startRadius: 0, endRadius: 144)
        )

        var earth = ctx
        earth.clip(to: globe)

        let gridColor = lit ? hv.orbGridConnected : hv.orbGridDisconnected
        for dy in [-52.0, -26, 0, 26, 52] {
            let extent = sqrt(max(0, r * r - dy * dy))
            earth.stroke(oval(120, 120 + dy, extent, 8), with: .color(gridColor.opacity(lit ? 0.20 : 0.14)), lineWidth: 0.55)
        }
        for rx in [30.0, 56.0] {
            earth.stroke(oval(120, 120, rx, r), with: .color(gridColor.opacity(lit ? 0.16 : 0.12)), lineWidth: 0.5)
        }

        let lon = 17 * Double.pi / 180 + (t.truncatingRemainder(dividingBy: 34) / 34) * 2 * .pi
        let c = cos(lon), s = sin(lon), tilt = 15.0 * Double.pi / 180
        let tc = cos(tilt), ts = sin(tilt)
        var dots = [Path(), Path(), Path()]
        for p in EarthAssets.samples {
            let xp = p.x * c - p.z * s
            let z = p.z * c + p.x * s
            let yp = p.y * tc - z * ts
            let depth = z * tc + p.y * ts
            if depth <= 0 { continue }
            let index = depth > 0.63 ? 2 : depth > 0.27 ? 1 : 0
            let dot = lit ? 0.72 : 0.63
            let qx = 120 + r * xp, qy = 120 - r * yp
            dots[index].addEllipse(in: CGRect(x: qx - dot, y: qy - dot, width: dot * 2, height: dot * 2))
        }
        let landColor = failed ? hv.failedColor.mixed(with: hv.orbLandDisconnected, amount: 0.62) :
            (active ? hv.orbLandConnected.mixed(with: hv.connectedColor, amount: 0.33) :
                (lit ? hv.orbLandConnected : hv.orbLandDisconnected))
        let landOpacities = lit ? [0.27, 0.45, 0.66] : [0.24, 0.39, 0.50]
        for i in dots.indices {
            earth.fill(dots[i], with: .color(landColor.opacity(landOpacities[i])))
        }

        let rimEnd = lit ? hv.orbRimEndConnected : hv.orbRimEndDisconnected
        ctx.stroke(
            globe,
            with: .linearGradient(
                .init(colors: [
                    hv.orbRimStart.opacity(lit ? 0.85 : 0.52),
                    hv.orbRimMid.opacity(palette.isDark ? 0.32 : 0.50),
                    rimEnd.opacity(lit ? 0.76 : 0.50)
                ]),
                startPoint: CGPoint(x: 68, y: 38),
                endPoint: CGPoint(x: 176, y: 200)
            ),
            lineWidth: 1.4
        )
        var gloss = Path()
        gloss.addArc(center: center, radius: 78, startAngle: .degrees(200), endAngle: .degrees(249), clockwise: false)
        ctx.stroke(gloss, with: .color(hv.orbRimStart.opacity(lit ? 0.66 : 0.38)), style: .init(lineWidth: 2, lineCap: .round))

        if active && located {
            let pinHalo = oval(120, 84, 11, 5)
            ctx.fill(pinHalo, with: .color(hv.connectedColor.opacity(0.20)))
            var pin = Path()
            pin.addArc(center: CGPoint(x: 120, y: 69), radius: 7.5, startAngle: .degrees(180), endAngle: .degrees(0), clockwise: false)
            pin.addCurve(to: CGPoint(x: 120, y: 84), control1: CGPoint(x: 127.5, y: 74), control2: CGPoint(x: 122.5, y: 80))
            pin.addCurve(to: CGPoint(x: 112.5, y: 69), control1: CGPoint(x: 117.5, y: 80), control2: CGPoint(x: 112.5, y: 74))
            pin.closeSubpath()
            ctx.fill(pin, with: .color(hv.orbPinFill.color))
            ctx.fill(oval(120, 69, 3.0, 3.0), with: .color(hv.orbPinCore.color))
        }

        flights(ctx, t, lit: lit, front: true)
    }

    private func flights(_ ctx: GraphicsContext, _ t: Double, lit: Bool, front: Bool) {
        let hv = palette.homeVisual
        let heights = [-36.0, 10, 42], periods = [24.4, 29.2, 34.2], starts = [-2.40, 0.31, 1.22]
        let tints = hv.orbSatelliteTints
        for i in 0..<3 {
            let speed = connecting ? 0.55 : 1.0
            let phase = (lit && !reduceMotion) ? (t * 2 * .pi / (periods[i] * speed)) : 0
            let angle = starts[i] + phase
            let depth = sin(angle)
            guard (depth >= 0) == front else { continue }
            let xpos = 120 + (connecting ? 98 : 104) * cos(angle)
            let ypos = 120 + heights[i] + 16 * depth + (i == 1 ? 0.045 : -0.045) * (xpos - 120)
            var g = ctx
            g.translateBy(x: xpos, y: ypos)
            g.scaleBy(x: 0.62 + 0.12 * depth, y: 0.62 + 0.12 * depth)
            g.rotate(by: .degrees(i == 1 ? 11 : -11))
            let tint = tints[i % tints.count]
            let strokeColor = tint.opacity(front ? (lit ? 0.72 : 0.39) : 0.32)
            let body = Path(roundedRect: CGRect(x: -4, y: -7, width: 8, height: 14), cornerRadius: 2)
            g.fill(body, with: .color(hv.orbSatelliteBody.color))
            g.stroke(body, with: .color(strokeColor), lineWidth: 1)
            for x in [-15.0, 5] {
                let wing = Path(roundedRect: CGRect(x: x, y: -4, width: 10, height: 8), cornerRadius: 1)
                g.fill(wing, with: .color(hv.orbSatellitePanel.color))
                g.stroke(wing, with: .color(strokeColor), lineWidth: 1)
                var grid = Path()
                grid.move(to: CGPoint(x: x + 5, y: -4)); grid.addLine(to: CGPoint(x: x + 5, y: 4))
                grid.move(to: CGPoint(x: x, y: 0)); grid.addLine(to: CGPoint(x: x + 10, y: 0))
                g.stroke(grid, with: .color(strokeColor.opacity(0.64)), lineWidth: 0.6)
            }
            g.fill(oval(0, 0, 1.8, 1.8), with: .color(lit ? hv.orbPowerIcon.color : strokeColor))
        }
    }
}

import Foundation
import SwiftUI

@main
struct AvaGlassThemeChecks {
    static func main() {
        precondition(AvaLayoutTheme.allCases.count == 3)
        var pages = Set<String>()
        for scheme in AvaColorScheme.allCases {
            let g = AvaThemePalette.resolve(layout: .glass, colorScheme: scheme)
            let n = AvaThemePalette.resolve(layout: .neon, colorScheme: scheme)
            let a = AvaThemePalette.resolve(layout: .atlas, colorScheme: scheme)
            precondition(g.isGlass && g.isDark && !g.isNeon)
            precondition(n.isDark && n.isNeon && !n.isGlass)
            precondition(!a.isDark && !a.isGlass && !a.isNeon)
            precondition(g.pageRGB != n.pageRGB && g.panelRGB != n.panelRGB)
            precondition(g.pageRGB != a.pageRGB && g.panelRGB != a.panelRGB)
            precondition(g.homeVisual != n.homeVisual && g.homeVisual != a.homeVisual)
            precondition(AvaRGB.contrast(g.inkRGB, g.panelRGB) >= 4.5)
            precondition(AvaRGB.contrast(g.mutedRGB, g.panelRGB) >= 4.5)
            precondition(AvaRGB.contrast(g.accentRGB, g.actionInkRGB) >= 4.5)
            pages.insert(g.pageRGB.hexString)
        }
        precondition(pages.count == 8)
        print("PASS: Glass is distinct, dark, eight palette tints and contrast checks; Neon and Atlas retained")
    }
}

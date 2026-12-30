import Foundation
import CoreFoundation
import SwiftUI

struct TrafficSample: Equatable, Sendable {
    let down,up: Double
}

enum LocalTraffic {
    struct Counts: Equatable {
        let downstream,upstream:UInt64
        static func parse(_ data:Data) -> Self? {
            guard let object=try? JSONSerialization.jsonObject(with:data) as? [String:Any] else { return nil }
            guard let stats=object["stat"] as? [[String:Any]], !stats.isEmpty else {return nil}
            var recognized=Set<String>()
            var d:UInt64=0,u:UInt64=0
            for row in stats {
                guard let name=row["name"] as? String,
                      ["inbound>>>local>>>traffic>>>uplink","inbound>>>local>>>traffic>>>downlink",
                       "inbound>>>web>>>traffic>>>uplink","inbound>>>web>>>traffic>>>downlink",
                       "inbound>>>lan-socks>>>traffic>>>uplink","inbound>>>lan-socks>>>traffic>>>downlink",
                       "inbound>>>lan-http>>>traffic>>>uplink","inbound>>>lan-http>>>traffic>>>downlink",
                       "inbound>>>ava-dns-http>>>traffic>>>uplink","inbound>>>ava-dns-http>>>traffic>>>downlink"].contains(name)
                else {continue}
                guard recognized.insert(name).inserted else{return nil}
                // Protobuf JSON omits its default zero for a named counter. A missing
                // counter record altogether is not evidence of zero usage.
                let value:UInt64
                if row["value"]==nil {value=0}
                else {
                    guard let n=(row["value"] as? String).flatMap(UInt64.init) ??
                              (row["value"] as? NSNumber).flatMap({ number in
                                 CFGetTypeID(number)==CFBooleanGetTypeID() ? nil : UInt64(number.stringValue)
                              }), n<=MacTrafficBytes.maxValue else{return nil}
                    value=n
                }
                if name.hasSuffix(">>>downlink") {
                    let sum=d.addingReportingOverflow(value); if sum.overflow {return nil}; d=sum.partialValue
                }
                if name.hasSuffix(">>>uplink") {
                    let sum=u.addingReportingOverflow(value); if sum.overflow {return nil}; u=sum.partialValue
                }
            }
            guard recognized.contains(where:{$0.hasSuffix(">>>uplink")}),
                  recognized.contains(where:{$0.hasSuffix(">>>downlink")}), MacTrafficBytes(down:d,up:u).total != nil else{return nil}
            return Self(downstream:d,upstream:u)
        }
    }
    static func read(binary:URL,port:Int)->Counts? {
        let p=Process(), stdout=Pipe()
        p.executableURL=binary
        p.arguments=["api","statsquery","--server=127.0.0.1:\(port)","-pattern","inbound>>>","-timeout","1"]
        p.environment=["PATH":"/usr/bin:/bin","LANG":"C","HOME":NSHomeDirectory()]
        p.standardOutput=stdout; p.standardInput=FileHandle.nullDevice; p.standardError=FileHandle.nullDevice
        do {try p.run()} catch {return nil}
        // With the fixed binary and read-only loopback endpoint there are at most six managed counters.
        let data=stdout.fileHandleForReading.readDataToEndOfFile()
        p.waitUntilExit()
        guard p.terminationStatus==0 else {return nil}
        return .parse(data)
    }
}

struct TrafficCard: View {
    let series: [TrafficSample]
    let value: TrafficSample?
    let language: AvaLanguage
    let connected: Bool
    let connecting: Bool
    let palette: AvaThemePalette

    private var locale: Locale { language.locale }

    private func formattedRate(_ mbps: Double?) -> (value: String, unit: String) {
        if !connected && !connecting {
            let zero = (0.0).formatted(.number.precision(.fractionLength(1)).locale(locale))
            return (zero, "Mbps")
        }
        guard let mbps, mbps.isFinite else { return ("—", "Mbps") }
        let clamped = max(0, mbps)
        if clamped == 0 {
            let zero = (0.0).formatted(.number.precision(.fractionLength(1)).locale(locale))
            return (zero, "Mbps")
        }
        if clamped < 1.0 {
            let kbps = clamped * 1000.0
            let digits = kbps >= 100 ? 0 : 1
            return (kbps.formatted(.number.precision(.fractionLength(0...digits)).locale(locale)), "Kbps")
        }
        if clamped < 1000.0 {
            let digits = clamped >= 100 ? 0 : clamped >= 10 ? 1 : 2
            return (clamped.formatted(.number.precision(.fractionLength(0...digits)).locale(locale)), "Mbps")
        }
        return ((clamped / 1000.0).formatted(.number.precision(.fractionLength(0...2)).locale(locale)), "Gbps")
    }

    var body: some View {
        let hv = palette.homeVisual
        let recent = Array(series.suffix(32))
        let peakVal = recent.reduce(0.0) { max($0, $1.down, $1.up) }
        let peakLabel: String? = (recent.count > 1 && peakVal > 0) ? {
            let f = formattedRate(peakVal)
            return "\(f.value) \(f.unit)"
        }() : nil

        HStack(spacing: 14) {
            VStack(alignment: .leading, spacing: 5) {
                rate(value?.down, icon: "arrow.down", label: language.translate("Download","دانلود"), color: hv.connectedColor.color)
                rate(value?.up, icon: "arrow.up", label: language.translate("Upload","آپلود"), color: hv.uploadColor.color)
            }
            .frame(minWidth: 102, alignment: .leading)

            VStack(alignment: .trailing, spacing: 2) {
                if let peakLabel {
                    Text(peakLabel)
                        .font(.system(size: 10.5, weight: .bold).monospacedDigit())
                        .foregroundStyle(palette.muted)
                        .environment(\.layoutDirection, .leftToRight)
                        .lineLimit(1)
                }
                Canvas { ctx, size in
                    let gridOpacity = palette.isDark ? 0.16 : 0.22
                    for frac in [0.22, 0.54, 0.86] {
                        var grid = Path()
                        grid.move(to: CGPoint(x: 2, y: size.height * frac))
                        grid.addLine(to: CGPoint(x: size.width - 2, y: size.height * frac))
                        ctx.stroke(grid, with: .color(hv.gridStroke.opacity(gridOpacity)), lineWidth: 0.85)
                    }
                    guard recent.count > 1 else {
                        var baseline = Path()
                        baseline.move(to: CGPoint(x: 2, y: size.height * 0.86))
                        baseline.addLine(to: CGPoint(x: size.width - 2, y: size.height * 0.86))
                        let baseColor = connected ? hv.connectedColor.opacity(0.45) : hv.gridStroke.opacity(0.35)
                        ctx.stroke(baseline, with: .color(baseColor), style: .init(lineWidth: 1.1, dash: [3, 4]))
                        return
                    }
                    let peak = max(0.02, peakVal)
                    let pairs: [([Double], Color, Color, Double)] = [
                        (recent.map(\.up), hv.uploadColor.color, hv.upPoint.color, 1.55),
                        (recent.map(\.down), hv.connectedColor.color, hv.downPoint.color, 1.85),
                    ]
                    var lastY: [Double] = []
                    for (points, strokeColor, pointColor, width) in pairs {
                        let layout = points.enumerated().map { index, y in
                            CGPoint(
                                x: 3 + (size.width - 6) * Double(index) / Double(max(points.count - 1, 1)),
                                y: size.height * (0.86 - 0.72 * max(0, y) / peak)
                            )
                        }
                        guard let first = layout.first, let last = layout.last else { continue }
                        var path = Path(); path.move(to: first)
                        for i in 1..<layout.count {
                            let a = layout[i - 1], b = layout[i], reach = (b.x - a.x) * 0.34
                            path.addCurve(
                                to: b,
                                control1: CGPoint(x: a.x + reach, y: a.y),
                                control2: CGPoint(x: b.x - reach, y: b.y)
                            )
                        }
                        var area = path
                        area.addLine(to: CGPoint(x: last.x, y: size.height))
                        area.addLine(to: CGPoint(x: first.x, y: size.height))
                        area.closeSubpath()
                        ctx.fill(
                            area,
                            with: .linearGradient(
                                .init(colors: [strokeColor.opacity(palette.isDark ? 0.18 : 0.11), .clear]),
                                startPoint: .zero,
                                endPoint: CGPoint(x: 0, y: size.height)
                            )
                        )
                        if palette.isNeon && width > 1.7 {
                            ctx.stroke(path, with: .color(strokeColor.opacity(0.12)), style: .init(lineWidth: 3.2, lineCap: .round))
                        }
                        ctx.stroke(path, with: .color(strokeColor), style: .init(lineWidth: width, lineCap: .round))
                        if lastY.first.map({ abs($0 - last.y) >= 3 }) ?? true {
                            ctx.fill(
                                Path(ellipseIn: CGRect(x: last.x - 2.3, y: last.y - 2.3, width: 4.6, height: 4.6)),
                                with: .color(pointColor)
                            )
                        }
                        lastY.append(last.y)
                    }
                }
                .environment(\.layoutDirection, .leftToRight)
                .frame(height: 46)
                .accessibilityHidden(true)
            }
            .frame(maxWidth: .infinity)
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 10)
        .background(palette.panelBackground(palette.isNeon ? hv.cardSurface.opacity(0.88) : hv.cardSurface.color, radius: 18))
    }

    private func rate(_ v: Double?, icon: String, label: String, color: Color) -> some View {
        let formatted = formattedRate(v)
        return HStack(spacing: 5) {
            Image(systemName: icon)
                .font(.system(size: 12, weight: .bold))
                .foregroundStyle(color)
                .accessibilityHidden(true)
            HStack(alignment: .firstTextBaseline, spacing: 4) {
                Text(formatted.value)
                    .font(.system(size: 17, weight: .heavy).monospacedDigit())
                    .foregroundStyle(palette.ink)
                    .lineLimit(1)
                Text(formatted.unit)
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundStyle(palette.muted)
                    .lineLimit(1)
            }
            .environment(\.layoutDirection, .leftToRight)
        }
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(label)
        .accessibilityValue("\(formatted.value) \(formatted.unit)")
    }
}

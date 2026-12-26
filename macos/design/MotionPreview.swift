import AppKit
import AVFoundation
import CoreVideo
import SwiftUI

private struct MotionFrame: View {
    private static let p = AvaThemePalette.resolve(layout: .neon, colorScheme: .teal)
    let t: Double
    private var connecting: Bool { t >= 1.5 && t < 3.9 }
    private var active: Bool { t >= 3.9 && t < 6.85 }
    private var failed: Bool { t >= 6.85 }
    private var status: String { connecting ? "Connecting" : active ? "Connected" : failed ? "Needs attention" : "Disconnected" }
    private var detail: String {
        if connecting { return "Starting secure connection" }
        if active { return "Local proxy ready" }
        if failed { return "The example connection ended" }
        return "Select a saved profile to start"
    }
    private var samples: [TrafficSample] {
        guard active else { return [] }
        let count = min(32, max(0, Int((t - 3.9) * 11)))
        return (0..<count).map { i in
            let x = Double(i)
            return .init(down: 0.4 + x * 0.13 + pow(sin(x * 0.29), 2) * 1.35,
                         up: 0.12 + x * 0.024 + pow(sin(x * 0.19), 2) * 0.6)
        }
    }

    var body: some View {
        let p = Self.p
        let tint = connecting ? p.homeVisual.connectingColor.color : active ? p.homeVisual.connectedColor.color : failed ? p.homeVisual.failedColor.color : p.muted
        VStack(spacing: 0) {
            HStack(spacing: 8) {
                if let logo = Neon.image("avatun-logo") { Image(nsImage: logo).resizable().scaledToFit().frame(width: 29, height: 29) }
                Text("avaclient").font(.system(size: 20, weight: .bold)).foregroundStyle(p.accent)
                Spacer()
                ForEach(["plus", "list.bullet", "gearshape"], id: \.self) { icon in
                    Image(systemName: icon).foregroundStyle(p.ink).font(.system(size: 14, weight: .semibold))
                        .frame(width: 36, height: 35)
                        .background(p.panelBackground(p.panelAlt, radius: 11))
                }
            }
            .padding(.horizontal, 18)
            .frame(height: 52)
            .background(p.nav)
            Divider().overlay(p.line)

            VStack(spacing: 11) {
                Label(status, systemImage: "circle.fill")
                    .font(.system(size: 22, weight: .bold, design: .rounded))
                    .foregroundStyle(tint)
                    .padding(.top, 16)
                Text(detail)
                    .font(.system(size: 12, weight: .semibold))
                    .foregroundStyle(p.ink)
                    .padding(.horizontal, 13)
                    .frame(height: 26)
                    .background(p.panelAlt, in: Capsule())
                AvaEarthPowerCore(diameter: 238, active: active, connecting: connecting, failed: failed,
                                  located: false, palette: p, previewTime: t,
                                  previewLockElapsed: active ? t - 3.9 : nil)
                TrafficCard(series: samples, value: samples.last, persian: false, connected: active,
                            connecting: connecting, palette: p)
                HStack {
                    VStack(alignment: .leading, spacing: 5) {
                        Text("Server  ·  OpenConnect").foregroundStyle(p.muted).font(.system(size: 11, weight: .semibold))
                        Text("Example gateway").foregroundStyle(p.ink).font(.system(size: 15, weight: .bold))
                    }
                    Spacer()
                    Capsule().fill(active ? tint.opacity(0.35) : p.raised).frame(width: 41, height: 23)
                        .overlay(alignment: active ? .trailing : .leading) {
                            Circle().fill(active ? tint : p.muted).frame(width: 17, height: 17).padding(3)
                        }
                }
                .padding(.horizontal, 14)
                .frame(height: 60)
                .background(p.panelBackground(p.panelAlt, radius: 16))
                Text("Motion preview  ·  Synthetic data")
                    .font(.system(size: 11, weight: .semibold)).foregroundStyle(p.muted).padding(.top, 4)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 18)
            .background { DotWorld(country: nil, palette: p).opacity(0.62) }
        }
        .frame(width: 448, height: 650)
        .background(p.page)
        .environment(\.colorScheme, .dark)
    }
}

@main private struct Render {
    @MainActor static func main() throws {
        NSApplication.shared.setActivationPolicy(.prohibited)
        let path = URL(fileURLWithPath: CommandLine.arguments[1])
        let fps: Int32 = 24
        let width = 672, height = 976
        let writer = try AVAssetWriter(outputURL: path, fileType: .mp4)
        let input = AVAssetWriterInput(mediaType: .video, outputSettings: [
            AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: width, AVVideoHeightKey: height,
            AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: 1_300_000]
        ])
        input.expectsMediaDataInRealTime = false
        let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [
            kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA,
            kCVPixelBufferWidthKey as String: width,
            kCVPixelBufferHeightKey as String: height,
            kCVPixelBufferCGImageCompatibilityKey as String: true,
            kCVPixelBufferCGBitmapContextCompatibilityKey as String: true
        ])
        precondition(writer.canAdd(input))
        writer.add(input)
        precondition(writer.startWriting(), writer.error?.localizedDescription ?? "Video writer unavailable")
        writer.startSession(atSourceTime: .zero)
        for i in 0..<8 * Int(fps) {
            try autoreleasepool {
                for _ in 0..<1500 where !input.isReadyForMoreMediaData {
                    if writer.status == .failed { throw writer.error ?? CocoaError(.fileWriteUnknown) }
                    Thread.sleep(forTimeInterval: 0.002)
                }
                let view = MotionFrame(t: Double(i) / Double(fps))
                let renderer = ImageRenderer(content: view)
                renderer.scale = 1.5
                renderer.isOpaque = true
                guard let image = renderer.cgImage, let pool = adaptor.pixelBufferPool else { throw CocoaError(.fileReadUnknown) }
                var item: CVPixelBuffer?
                guard CVPixelBufferPoolCreatePixelBuffer(kCFAllocatorDefault, pool, &item) == kCVReturnSuccess,
                      let buffer = item else { throw CocoaError(.fileWriteUnknown) }
                CVPixelBufferLockBaseAddress(buffer, [])
                defer { CVPixelBufferUnlockBaseAddress(buffer, []) }
                guard let ctx = CGContext(data: CVPixelBufferGetBaseAddress(buffer), width: width, height: height,
                    bitsPerComponent: 8, bytesPerRow: CVPixelBufferGetBytesPerRow(buffer),
                    space: CGColorSpaceCreateDeviceRGB(),
                    bitmapInfo: CGBitmapInfo.byteOrder32Little.rawValue | CGImageAlphaInfo.noneSkipFirst.rawValue)
                else { throw CocoaError(.fileWriteUnknown) }
                ctx.draw(image, in: CGRect(x: 0, y: 0, width: width, height: height))
                guard adaptor.append(buffer, withPresentationTime: CMTime(value: Int64(i), timescale: fps))
                else { throw writer.error ?? CocoaError(.fileWriteUnknown) }
                if i == 108 {
                    let still = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])
                    try still?.write(to: path.deletingPathExtension().appendingPathExtension("png"))
                }
            }
        }
        input.markAsFinished()
        let done = DispatchSemaphore(value: 0)
        writer.finishWriting { done.signal() }
        precondition(done.wait(timeout: .now()+30) == .success && writer.status == .completed,
                     writer.error?.localizedDescription ?? "Video writer failed")
        print("Rendered 8 seconds of synthetic motion to \(path.path)")
    }
}

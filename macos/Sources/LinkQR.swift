import AppKit
import CoreImage
import CoreImage.CIFilterBuiltins
import ImageIO
import SwiftUI
import Vision

enum LinkQR {
    static func scan(_ url:URL) -> String? {
        guard let size=try? url.resourceValues(forKeys:[.fileSizeKey]).fileSize,size<=20_000_000,
              let source=CGImageSourceCreateWithURL(url as CFURL,nil),
              let image=CGImageSourceCreateThumbnailAtIndex(source,0,[
                kCGImageSourceCreateThumbnailFromImageAlways:true,
                kCGImageSourceCreateThumbnailWithTransform:true,
                kCGImageSourceThumbnailMaxPixelSize:2000
              ] as CFDictionary) else {return nil}
        let request=VNDetectBarcodesRequest()
        request.symbologies=[.qr]
        do {try VNImageRequestHandler(cgImage:image).perform([request])} catch {return nil}
        let results=Set((request.results ?? []).compactMap(\.payloadStringValue))
        guard results.count==1,let value=results.first,value.utf8.count<=8192 else {return nil}
        return value
    }
    static func make(_ value:String) -> NSImage? {
        guard value.utf8.count<=2400 else {return nil}
        let filter=CIFilter.qrCodeGenerator()
        filter.message=Data(value.utf8)
        filter.correctionLevel="M"
        guard let output=filter.outputImage else {return nil}
        let extent=output.extent.insetBy(dx:-4,dy:-4)
        let quiet=output.composited(over:CIImage(color:.white).cropped(to:extent))
            .transformed(by:CGAffineTransform(scaleX:6,y:6))
        guard let cg=CIContext().createCGImage(quiet,from:quiet.extent) else {return nil}
        return NSImage(cgImage:cg,size:NSSize(width:cg.width,height:cg.height))
    }
}

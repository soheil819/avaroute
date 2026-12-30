import Foundation
import SwiftUI

/// Explicit request through the already connected local HTTP proxy, using the
/// same GeoJS service as Android. No GPS or system clock/time-zone mutation.
private struct MacExitMetadata:Decodable {
    let ip:String?
    let country:String?
    let city:String?
    let timezone:String?
}
struct MacExitLocation:View {
    let port:Int?
    let language:AvaLanguage,palette:AvaThemePalette
    @State private var metadata:MacExitMetadata?
    @State private var working=false
    @State private var failed=false
    @State private var operation:Task<Void,Never>?
    private func tr(_ en:String,_ fa:String)->String{language.translate(en,fa)}
    var body:some View {
        VStack(alignment:.leading,spacing:8){
            Text(tr("Exit location and time zone","موقعیت و منطقه زمانی خروجی")).font(.headline)
            Text(tr("Looks up the proxy exit using GeoJS. It does not change the Mac’s GPS or system time zone.","موقعیت خروجی از GeoJS خوانده می‌شود؛ GPS یا منطقه زمانی سیستم مک تغییر نمی‌کند.")).font(.caption).foregroundStyle(palette.muted)
            if let data=metadata {
                Text([data.city,data.country,data.ip].compactMap{$0}.joined(separator:" · ")).font(.caption).textSelection(.enabled)
                if let zone=data.timezone,let tz=TimeZone(identifier:zone) {
                    Text(zone).font(.caption.monospaced())
                    TimelineView(.periodic(from:Date(),by:1)) {context in
                        Text(Self.formatted(context.date,zone:tz,locale:language.locale)).font(.title3.monospacedDigit())
                    }
                }
            }
            if failed {Text(tr("Exit location unavailable","موقعیت خروجی در دسترس نیست")).font(.caption).foregroundStyle(palette.danger)}
            Button(working ? tr("Checking…","در حال بررسی…"):tr("Check exit location","بررسی موقعیت خروجی")){
                guard let port else{return};working=true;failed=false
                operation=Task {
                    let worker=Task.detached(priority:.utility){Self.lookup(port:port)}
                    let result=await withTaskCancellationHandler(operation:{await worker.value},onCancel:{worker.cancel()})
                    guard !Task.isCancelled else{return}
                    metadata=result;failed=result==nil;working=false
                }
            }.disabled(port==nil || working)
        }.padding(14).background(palette.panelBackground(radius:16))
        .onChange(of:port){_ in operation?.cancel();metadata=nil;working=false;failed=false}
        .onDisappear{operation?.cancel();working=false}
    }
    private static func formatted(_ date:Date,zone:TimeZone,locale:Locale)->String {
        let f=DateFormatter();f.locale=locale;f.timeZone=zone;f.timeStyle = .medium;return f.string(from:date)
    }
    nonisolated private static func lookup(port:Int)->MacExitMetadata? {
        guard (1024...65535).contains(port) else{return nil}
        let process=Process(),output=Pipe()
        process.executableURL=URL(fileURLWithPath:"/usr/bin/curl")
        process.arguments=["-q","--silent","--show-error","--fail","--proxy","http://127.0.0.1:\(port)","--noproxy","","--proto","=https","--max-time","12","--max-filesize","8192","--url","https://get.geojs.io/v1/ip/geo.json"]
        process.environment=["PATH":"/usr/bin:/bin","LANG":"C","HOME":"/var/empty"]
        process.standardInput=FileHandle.nullDevice;process.standardOutput=output;process.standardError=FileHandle.nullDevice
        do{try process.run()}catch{return nil}
        while process.isRunning && !Task.isCancelled{Thread.sleep(forTimeInterval:0.05)}
        if Task.isCancelled{if process.isRunning{process.terminate()};return nil}
        let data=output.fileHandleForReading.readDataToEndOfFile()
        guard process.terminationStatus==0,data.count<=8192 else{return nil}
        return try? JSONDecoder().decode(MacExitMetadata.self,from:data)
    }
}

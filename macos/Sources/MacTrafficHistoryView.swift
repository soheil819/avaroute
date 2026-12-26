import AppKit
import SwiftUI
import UniformTypeIdentifiers

@MainActor struct MacTrafficHistoryView:View {
    @ObservedObject var model:ProxyRuntime
    @ObservedObject private var ledger:MacTrafficLedger
    let language:AvaLanguage
    let palette:AvaThemePalette
    @Environment(\.dismiss) private var dismiss
    @State private var from=Date()
    @State private var to=Date()
    @State private var manualDay=Date()
    @State private var exactRange=false
    @State private var manualValue=""
    @State private var unit="GB"
    @State private var sameScope=false
    @State private var captureServerStart=""
    @State private var captureServerEnd=""
    @State private var captureScope=false
    @State private var showDifference=false
    @State private var confirmReset=false
    @State private var deleteEntry:MacManualTraffic?
    @State private var message:String?
    @State private var now=Date()

    init(model:ProxyRuntime,language:AvaLanguage,palette:AvaThemePalette) {
        self.model=model;self.ledger=model.trafficLedger;self.language=language;self.palette=palette
    }
    private func tr(_ en:String,_ fa:String)->String { MacTrafficStrings.translate(language,en,fa) }
    private var start:String {MacTrafficDates.key(from)}
    private var end:String {MacTrafficDates.key(to)}
    private var dates:[String] {
        MacTrafficDates.valid(from:start,to:end) ? MacTrafficDates.days(from:start,to:end):[]
    }
    private var summary:MacTrafficSummary { ledger.summary(from:start,to:end) }
    private var selectedManual:[MacManualTraffic] {
        ledger.data.manual.filter{ $0.from>=start && $0.to<=end && ($0.from==$0.to || ($0.from==start && $0.to==end)) }
            .sorted{ $0.from==$1.from ? $0.to<$1.to:$0.from<$1.from }
    }
    private func fmt(_ n:UInt64?)->String {
        guard let n else{return "—"}
        return n.formatted(.number.locale(language.locale))+" B ("+(Double(n)/1_000_000_000).formatted(.number.precision(.fractionLength(3)).locale(language.locale))+" GB)"
    }
    private func difference(_ local:UInt64,_ server:UInt64)->String {
        let diff=server>=local ? server-local:local-server
        return (server==local ? "":server>local ? "+":"−")+fmt(diff)
    }
    private func percent(_ local:UInt64,_ server:UInt64)->String {
        guard let value=MacTrafficSummary.percentage(local:local,server:server) else{return "—"}
        return (value>0 ? "+":"")+value.formatted(.number.precision(.fractionLength(2)).locale(language.locale))+"%"
    }
    private func clock(_ date:Date?)->String {
        guard let date else{return "—"}
        return date.formatted(Date.FormatStyle(date:.omitted,time:.standard,locale:language.locale))
    }
    private var connected:Bool { if case .ready=model.state {return true}else{return false} }
    private var liveFresh:Bool {
        guard connected,let at=model.liveTraffic?.phoneAt else{return false}
        let age=now.timeIntervalSince(at)
        return age>=(-3) && age<=15
    }
    private var serverFresh:Bool {
        guard liveFresh,let s=model.liveTraffic,s.status == .matched,let at=s.serverAt else{return false}
        let age=now.timeIntervalSince(at)
        return age>=(-3) && age<=150
    }
    private func metric(_ name:String,_ value:String)->some View {
        VStack(alignment:.leading,spacing:4){
            Text(name).foregroundStyle(palette.muted).font(.caption)
            Text(value).font(.system(.body,design:.monospaced).weight(.semibold))
                .textSelection(.enabled).environment(\.layoutDirection,.leftToRight)
        }.frame(maxWidth:.infinity,alignment:.leading)
    }
    private func note(_ text:String)->some View {
        Text(text).font(.caption).foregroundStyle(palette.muted).fixedSize(horizontal:false,vertical:true)
    }
    private func heading(_ text:String)->some View {
        Text(text).font(.headline).accessibilityAddTraits(.isHeader)
    }
    private func card<Content:View>(@ViewBuilder _ content:()->Content)->some View {
        VStack(alignment:.leading,spacing:12,content:content).padding(14).frame(maxWidth:.infinity,alignment:.leading)
            .background(palette.panelBackground(radius:14))
    }
    var body:some View {
        VStack(spacing:0){
            HStack{
                Label(tr("Traffic monitor","پایش ترافیک"),systemImage:"chart.xyaxis.line").font(.title2.bold())
                Spacer()
                Button(tr("Close","بستن")){dismiss()}.keyboardShortcut(.cancelAction)
            }.padding()
            Divider()
            ScrollView {
                VStack(alignment:.leading,spacing:12){
                    note(tr("Only bytes counted by AvaRoute’s managed local proxy are measured, not all Mac traffic or encrypted tunnel overhead.","فقط بایت‌های ثبت‌شدهٔ پراکسی محلی آواروت اندازه‌گیری می‌شوند، نه تمام ترافیک مک یا سربار رمزنگاری تونل."))
                    if ledger.failed {
                        Text(tr("Could not read or save traffic history. Existing data was not overwritten.","خواندن یا ذخیرهٔ تاریخچه ناموفق بود. داده‌های قبلی بازنویسی نشده‌اند."))
                            .foregroundStyle(.red)
                    }
                    liveCard
                    captureCard
                    rangeCard
                    if !dates.isEmpty && !ledger.failed {
                        historyCard
                        manualCard
                    }
                    if let message {note(message)}
                }.padding(16)
            }
        }
        .background(palette.panel)
        .foregroundStyle(palette.ink)
        .frame(minWidth:540,idealWidth:630,minHeight:550,idealHeight:710)
        .environment(\.locale,language.locale)
        .environment(\.layoutDirection,language.isRTL ? .rightToLeft:.leftToRight)
        .onAppear {ledger.prune();ledger.flush()}
        .onReceive(Timer.publish(every:2,on:.main,in:.common).autoconnect()){date in
            now=date;ledger.prune();ledger.flush()
        }
        .alert(tr("Reset usage comparison","ریست مقایسهٔ حجم"),isPresented:$confirmReset){
            Button(tr("Reset comparison","ریست مقایسه"),role:.destructive){
                if !model.resetTrafficComparisons(){message=tr("Reset failed","ریست ناموفق بود")}
            }
            Button(tr("Cancel","انصراف"),role:.cancel){}
        } message:{
            Text(tr("Delete only automatic matched traffic comparisons. Recorded local bytes and manual reports remain.","فقط نمونه‌های مقایسهٔ خودکار حذف می‌شوند؛ تاریخچهٔ مصرف مک و گزارش‌های دستی باقی می‌مانند."))
        }
        .alert(tr("Delete manual usage?","گزارش دستی حذف شود؟"),isPresented:Binding(get:{deleteEntry != nil},set:{if !$0 {deleteEntry=nil}})){
            Button(tr("Delete","حذف"),role:.destructive){
                if let entry=deleteEntry {ledger.removeManual(entry.id)}
                deleteEntry=nil
            }
            Button(tr("Cancel","انصراف"),role:.cancel){deleteEntry=nil}
        }
    }

    private var liveCard:some View {
        card{
            HStack{
                Circle().fill(liveFresh ? palette.accent:palette.muted).frame(width:8,height:8)
                heading(tr("Automatic live monitoring","پایش زندهٔ خودکار"))
                Spacer()
                Button(tr("Reset comparison","ریست مقایسه")){confirmReset=true}.disabled(ledger.failed)
            }
            if case .dns=model.state {
                note(tr("DNS-only mode has no reliable traffic counter.","حالت فقط DNS شمارندهٔ معتبر ترافیک ندارد."))
            } else if liveFresh {
                note(tr("Local proxy monitor is live","پایش پراکسی محلی زنده است"))
            } else if connected {
                note(tr("Waiting for a fresh local sample","در انتظار نمونهٔ محلی تازه"))
            } else {
                note(tr("Proxy disconnected","پراکسی قطع است"))
            }
            if let s=model.liveTraffic {
                HStack{
                    metric(tr("Recorded duration","مدت ثبت‌شده"),String(format:"%02d:%02d:%02d",Int(s.duration)/3600,(Int(s.duration)/60)%60,Int(s.duration)%60))
                    metric(tr("Last local sample","آخرین نمونهٔ مک"),clock(s.phoneAt))
                }
                HStack{
                    metric(tr("Upload","آپلود"),fmt(s.bytes?.up))
                    metric(tr("Download","دانلود"),fmt(s.bytes?.down))
                }
                metric(tr("Local total since monitoring began","کل مک از شروع پایش"),fmt(s.bytes?.total))
                if !liveFresh && s.bytes != nil {note(tr("Previous data, not a current sample.","دادهٔ قبلی، نه نمونهٔ جاری."))}
                if s.localGaps>0 {note(tr("Counter reset or gap: recorded total may be incomplete.","وقفه یا ریست شمارنده؛ مقدار ثبت‌شده کامل نیست."))}
                Divider()
                let status:String = {
                    switch s.status {
                    case .noAccount:return tr("No eligible HTTPS account","حساب HTTPS قابل مقایسه در دسترس نیست")
                    case .checking:return tr("Reading server sample","در حال دریافت نمونهٔ سرور")
                    case .waiting:return tr("Waiting for the second valid sample","در انتظار نمونهٔ دوم معتبر")
                    case .matched:return serverFresh ? tr("Live comparison active","مقایسهٔ زنده فعال است"):tr("Server sample is stale","نمونهٔ سرور قدیمی است")
                    case .missing:return tr("Server sample unavailable","خواندن سرور ناموفق یا ناقص")
                    case .closed:return tr("Proxy disconnected","پراکسی قطع است")
                    }
                }()
                Text(status).font(.subheadline.weight(.semibold))
                note(tr("Last valid server sample","آخرین نمونهٔ معتبر سرور")+": "+clock(s.serverAt))
                if s.intervals>0 {
                    if !serverFresh {note(tr("Last valid matched intervals only, not a current difference.","فقط آخرین بازه‌های معتبر، نه اختلاف لحظه‌ای."))}
                    HStack{
                        metric(tr("Local in matched intervals","مک در بازه‌های مشترک"),fmt(s.pairedLocal))
                        metric(tr("Server in matched intervals","سرور در بازه‌های مشترک"),fmt(s.pairedServer))
                    }
                    HStack{
                        metric(tr("Server − local difference","اختلاف سرور − مک"),difference(s.pairedLocal,s.pairedServer))
                        metric(tr("Percentage difference","درصد اختلاف"),percent(s.pairedLocal,s.pairedServer))
                    }
                    note("\(s.intervals) "+tr("matched intervals","بازهٔ معتبر")+" · \(s.gaps) "+tr("gaps","وقفه"))
                } else {
                    note(tr("Difference is unknown, not assumed zero.","اختلاف هنوز نامشخص است؛ صفر فرض نمی‌شود."))
                }
            }
        }
    }

    private var captureCard:some View {
        card{
            heading(tr("Debug capture","ثبت دیباگ"))
            note(tr("Start and stop before disconnecting. This capture uses exact local counter deltas; automatic server comparison remains separate.","قبل از قطع اتصال، پایش را شروع و متوقف کنید. این ثبت از اختلاف دقیق شمارنده مک استفاده می‌کند؛ مقایسه خودکار سرور جداست."))
            HStack{
                Button(tr("Start local capture","شروع ثبت محلی")){
                    if model.startTrafficCapture(){
                        captureServerStart="";captureServerEnd="";captureScope=false;message=nil
                    } else {message=tr("Wait for a fresh local sample.","منتظر نمونهٔ تازه مک بمانید.")}
                }.disabled(!liveFresh || model.trafficCapture?.running==true)
                Button(tr("Stop capture","توقف ثبت")){model.stopTrafficCapture()}
                    .disabled(model.trafficCapture?.running != true)
            }
            if let capture=model.trafficCapture {
                if capture.incomplete {note(tr("Capture incomplete; only last verified bytes are shown. No server delta is calculated.","ثبت ناقص است؛ فقط آخرین بایت‌های تأییدشده نشان داده می‌شود. اختلاف سرور محاسبه نمی‌شود."))}
                HStack{
                    metric(tr("Recorded duration","مدت ثبت‌شده"),String(format:"%02d:%02d:%02d",Int(capture.duration)/3600,(Int(capture.duration)/60)%60,Int(capture.duration)%60))
                    metric(tr("Upload","آپلود"),fmt(capture.bytes.up))
                    metric(tr("Download","دانلود"),fmt(capture.bytes.down))
                }
                HStack{
                    metric(tr("Capture start","شروع ثبت"),clock(capture.baseline.at))
                    metric(tr("Last local sample","آخرین نمونهٔ مک"),clock(capture.last.at))
                }
                if !capture.running && !capture.incomplete {
                    note(tr("For manual comparison, enter exact cumulative server totals at the capture start and end, in bytes.","برای مقایسه دستی، مقدار تجمعی دقیق مصرف سرور در شروع و پایان ثبت را به بایت وارد کنید."))
                    TextField(tr("Starting server total (B)","شمارنده شروع سرور (B)"),text:$captureServerStart)
                    TextField(tr("Ending server total (B)","شمارنده پایان سرور (B)"),text:$captureServerEnd)
                    Toggle(tr("Same account and exact capture interval","همان حساب و دقیقاً همان بازه ثبت"),isOn:$captureScope)
                    if let a=MacManualTraffic.bytes(captureServerStart,unit:"B"),
                       let b=MacManualTraffic.bytes(captureServerEnd,unit:"B"),
                       let server=capture.manualServerDelta(start:a,end:b,sameScope:captureScope),
                       let local=capture.bytes.total {
                        HStack{
                            metric(tr("Server usage","مصرف سرور"),fmt(server))
                            metric(tr("Estimated difference","اختلاف تخمینی"),difference(local,server))
                            metric(tr("Percentage difference","درصد اختلاف"),percent(local,server))
                        }
                    } else {note(tr("Difference is unknown, not assumed zero.","اختلاف هنوز نامشخص است؛ صفر فرض نمی‌شود."))}
                }
            }
        }
    }

    private var rangeCard:some View {
        card{
            heading(tr("60-day traffic history","تاریخچهٔ مصرف ۶۰ روزه"))
            HStack{
                DatePicker(tr("From","از تاریخ"),selection:$from,in:MacTrafficDates.oldest()...Date(),displayedComponents:.date)
                DatePicker(tr("To","تا تاریخ"),selection:$to,in:MacTrafficDates.oldest()...Date(),displayedComponents:.date)
            }
            HStack{
                ForEach([1,7,30,60],id:\.self){n in
                    Button(n==1 ? tr("Today","امروز") : n==7 ? tr("7 days","۷ روز") : n==30 ? tr("30 days","۳۰ روز"):tr("60 days","۶۰ روز")){
                        to=Date()
                        from=MacTrafficDates.calendar.date(byAdding:.day,value:1-n,to:to) ?? to
                        manualDay=to
                    }
                }
                Spacer()
                Button(tr("Export CSV","خروجی CSV")){exportCSV()}.disabled(dates.isEmpty || ledger.failed)
            }
            if dates.isEmpty {note(tr("Choose an inclusive range within the last 60 days.","بازه باید در ۶۰ روز اخیر و تاریخ شروع قبل یا برابر پایان باشد."))}
            note(tr("Unknown days are not zero. No subscription links, destinations or packet contents are stored.","روزهای نامشخص صفر نیستند. هیچ لینک اشتراک، آدرس مقصد یا محتوای ترافیک ذخیره نمی‌شود."))
        }
    }

    private var historyCard:some View {
        card{
            heading(tr("All recorded local traffic","کل مصرف ثبت‌شدهٔ مک"))
            HStack{
                metric(tr("Upload in range","ارسال در بازه"),fmt(summary.local == nil ? nil:summary.bytes.up))
                metric(tr("Download in range","دریافت در بازه"),fmt(summary.local == nil ? nil:summary.bytes.down))
            }
            metric(tr("Total in range","مجموع در بازه"),fmt(summary.local))
            if summary.localGaps>0 {note(tr("Counter reset or gap: recorded total may be incomplete.","وقفه یا ریست شمارنده؛ مقدار ثبت‌شده کامل نیست."))}
            Divider()
            heading(tr("Local vs server usage","اختلاف مصرف مک و سرور"))
            if summary.paired {
                HStack{
                    metric(tr("Local in matched intervals","مک در بازه‌های مشترک"),fmt(summary.peerLocal))
                    metric(tr("Server in matched intervals","سرور در بازه‌های مشترک"),fmt(summary.peerServer))
                }
                HStack{
                    metric(tr("Server − local difference","اختلاف سرور − مک"),difference(summary.peerLocal,summary.peerServer))
                    metric(tr("Percentage difference","درصد اختلاف"),percent(summary.peerLocal,summary.peerServer))
                }
                note("\(summary.intervals) "+tr("matched intervals","بازهٔ معتبر")+" · \(summary.peerGaps) "+tr("gaps","وقفه"))
                chartLegend
                MacTrafficChart(points:dates.map{day in
                    let r=ledger.summary(from:day,to:day)
                    return r.paired ? (Double(r.peerLocal),Double(r.peerServer)):nil
                },differenceMode:false,palette:palette).frame(height:126)
                Toggle(tr("Show difference chart","نمایش نمودار اختلاف"),isOn:$showDifference)
                if showDifference {
                    MacTrafficChart(points:dates.map{day in
                        let r=ledger.summary(from:day,to:day)
                        return r.paired ? (Double(r.peerLocal),Double(r.peerServer)):nil
                    },differenceMode:true,palette:palette).frame(height:90)
                }
                note(tr("Percentage is based on the sum of matched intervals. If local usage is zero, the percentage is undefined.","درصد از مجموع بازه‌های مشترک محاسبه می‌شود؛ با مصرف صفر مک، درصد تعریف نمی‌شود."))
            } else {
                note(tr("No valid matched intervals in this range. Difference is unknown, not zero.","هنوز نمونهٔ مشترک معتبری در این بازه ثبت نشده. اختلاف نامشخص است، نه صفر."))
            }
            note(tr("Matched windows only, not all daily usage. Shared accounts, routing, reporting delay and protocol overhead can cause differences; not a billing verdict.","فقط بازه‌های مشترک، نه کل مصرف روز. اشتراک روی دستگاه دیگر، مسیریابی، تأخیر گزارش و سربار پروتکل ممکن است اختلاف ایجاد کنند؛ این نتیجهٔ قطعی صورت‌حساب نیست."))
            ForEach(Array(dates.reversed()),id:\.self){day in
                let r=ledger.summary(from:day,to:day)
                Divider()
                HStack(alignment:.top){
                    VStack(alignment:.leading,spacing:4){
                        Text(day).font(.system(.body,design:.monospaced).bold()).environment(\.layoutDirection,.leftToRight)
                        note(tr("Local usage","مصرف مک")+": "+fmt(r.local))
                    }
                    Spacer()
                    VStack(alignment:.trailing,spacing:4){
                        note(tr("Matched local","مک مشترک")+": "+fmt(r.paired ? r.peerLocal:nil))
                        note(tr("Matched server","سرور مشترک")+": "+fmt(r.paired ? r.peerServer:nil))
                        if r.paired {note(tr("Difference","اختلاف")+": "+difference(r.peerLocal,r.peerServer)+" · "+percent(r.peerLocal,r.peerServer))}
                    }
                }
            }
        }
    }

    private var chartLegend:some View {
        HStack(spacing:14){
            HStack{Circle().fill(palette.homeVisual.connectedColor.color).frame(width:9,height:9);note(tr("Local usage","مصرف مک"))}
            HStack{Circle().fill(.orange).frame(width:9,height:9);note(tr("Server usage","مصرف سرور"))}
        }
    }

    private var manualCard:some View {
        card{
            heading(tr("Manual server usage","مصرف دستی سرور"))
            note(tr("Enter combined upload and download for one day or the exact selected range, not a remaining quota or lifetime counter.","مجموع ارسال و دریافت یک روز یا کل بازه را وارد کنید؛ نه حجم باقی‌مانده یا شمارندهٔ مادام‌العمر."))
            Toggle(tr("Exact selected range","کل همین بازه"),isOn:$exactRange)
            if !exactRange {
                DatePicker(tr("Date","تاریخ"),selection:$manualDay,in:MacTrafficDates.oldest()...Date(),displayedComponents:.date)
            }
            HStack{
                TextField(tr("Usage","مصرف"),text:$manualValue)
                Picker(tr("Unit","واحد"),selection:$unit){ForEach(["B","MB","GB"],id:\.self){Text($0).tag($0)}}.frame(width:120)
            }
            Toggle(tr("Same account, same dates and all recorded local traffic","همان حساب، همان تاریخ‌ها و تمام مصرف ثبت‌شدهٔ مک"),isOn:$sameScope)
            Button(tr("Save manual report","ذخیرهٔ گزارش دستی")){
                let a=exactRange ? start:MacTrafficDates.key(manualDay),b=exactRange ? end:a
                guard let bytes=MacManualTraffic.bytes(manualValue,unit:unit),
                      a>=start,b<=end,
                      ledger.upsert(.init(from:a,to:b,server:bytes,sameScope:sameScope)) else {
                    message=tr("Check the amount and date range.","مقدار مصرف و بازهٔ تاریخ را بررسی کنید.");return
                }
                manualValue="";sameScope=false;message=nil
            }.disabled(manualValue.isEmpty)
            let daily=selectedManual.filter{$0.from==$0.to && ledger.manualComparison($0) != nil}
            if !daily.isEmpty {
                chartLegend
                MacTrafficChart(points:dates.map{day in
                    guard let e=daily.first(where:{$0.from==day}),let local=ledger.manualComparison(e)?.local else{return nil}
                    return (Double(local),Double(e.server))
                },differenceMode:false,palette:palette).frame(height:120)
            }
            ForEach(selectedManual){entry in
                Divider()
                HStack{
                    VStack(alignment:.leading,spacing:5){
                        Text(entry.from+(entry.from==entry.to ? "":" → "+entry.to)).font(.subheadline.bold()).environment(\.layoutDirection,.leftToRight)
                        note(tr("Server usage","مصرف سرور")+": "+fmt(entry.server))
                        if let local=ledger.manualComparison(entry)?.local {
                            note(tr("Estimated difference","اختلاف تخمینی")+": "+difference(local,entry.server)+" · "+percent(local,entry.server))
                        } else {note(tr("Scope or local samples not confirmed","محدوده یا نمونه‌های مک تأیید نشده‌اند"))}
                    }
                    Spacer()
                    Button(tr("Edit","ویرایش")){
                        exactRange=entry.from != entry.to
                        manualDay=MacTrafficDates.date(entry.from) ?? Date()
                        manualValue=String(entry.server);unit="B";sameScope=entry.sameScope
                    }
                    Button(role:.destructive){deleteEntry=entry} label:{Image(systemName:"trash")}
                        .accessibilityLabel(tr("Delete","حذف"))
                }
            }
            note(tr("Manual daily and exact-range values are independent. They never add together or replace the automatic comparison.","مقادیر دستی روزانه و کل بازه مستقل‌اند؛ با هم جمع نمی‌شوند و جایگزین مقایسهٔ خودکار نیستند."))
        }
    }

    private func exportCSV(){
        guard !dates.isEmpty, !ledger.failed else{return}
        var lines=["TYPE,FROM,TO,LOCAL_UPLOAD,LOCAL_DOWNLOAD,LOCAL_SAMPLES,LOCAL_GAPS,MATCHED_LOCAL,MATCHED_SERVER,INTERVALS,COMPARISON_GAPS,SERVER_MINUS_LOCAL,PERCENT,MANUAL_SERVER,SAME_SCOPE"]
        for day in dates{
            let r=ledger.summary(from:day,to:day)
            let measured=r.local != nil
            let diff=r.paired ? String(Int64(r.peerServer)-Int64(r.peerLocal)):""
            let pct=r.paired ? MacTrafficSummary.percentage(local:r.peerLocal,server:r.peerServer).map{String($0)} ?? "":""
            lines.append(["automatic",day,day,measured ? String(r.bytes.up):"",measured ? String(r.bytes.down):"",String(r.samples),String(r.localGaps),
                          r.paired ? String(r.peerLocal):"",r.paired ? String(r.peerServer):"",String(r.intervals),String(r.peerGaps),diff,pct,"",""].joined(separator:","))
        }
        for e in selectedManual {
            let local=ledger.manualComparison(e)?.local
            let diff=local.map{String(Int64(e.server)-Int64($0))} ?? ""
            let pct=local.flatMap{MacTrafficSummary.percentage(local:$0,server:e.server)}.map{String($0)} ?? ""
            lines.append(["manual",e.from,e.to,"","","","","","","","",diff,pct,String(e.server),e.sameScope ? "true":"false"].joined(separator:","))
        }
        let panel=NSSavePanel()
        panel.allowedContentTypes=[.commaSeparatedText]
        panel.nameFieldStringValue="AvaRoute-traffic-\(start)-\(end).csv"
        if panel.runModal() == .OK,let url=panel.url {
            do {
                try (lines.joined(separator:"\n")+"\n").write(to:url,atomically:true,encoding:.utf8)
                message=tr("Report saved","گزارش ذخیره شد")
            }catch{message=tr("Could not save report","ذخیرهٔ گزارش ناموفق بود")}
        }
    }
}

private struct MacTrafficChart:View {
    let points:[(Double,Double)?]
    let differenceMode:Bool
    let palette:AvaThemePalette
    var body:some View {
        Canvas{context,size in
            guard !points.isEmpty else{return}
            let pad:Double=7
            let valid=points.compactMap{$0}
            let scale=max(1,valid.reduce(0){acc,v in
                max(acc,differenceMode ? abs(v.1-v.0):max(v.0,v.1))
            })
            let width=max(1,Double(size.width)-pad*2),height=max(1,Double(size.height)-pad*2)
            let baseline=pad+height*(differenceMode ? 0.5:1)
            var grid=Path();grid.move(to:CGPoint(x:pad,y:baseline));grid.addLine(to:CGPoint(x:pad+width,y:baseline))
            context.stroke(grid,with:.color(palette.muted.opacity(0.65)),style:.init(lineWidth:1,dash:[3,3]))
            func x(_ i:Int)->Double { points.count==1 ? pad+width/2:pad+width*Double(i)/Double(points.count-1) }
            func y(_ v:Double)->Double { differenceMode ? baseline-v/scale*height/2:baseline-v/scale*height }
            if differenceMode {
                for (i,p) in points.enumerated(){guard let p else{continue}
                    let d=p.1-p.0, px=x(i),py=y(d)
                    if d==0 {context.fill(Path(ellipseIn:CGRect(x:px-2,y:py-2,width:4,height:4)),with:.color(palette.muted))}
                    else {
                        let bw=min(10,max(2,width/Double(points.count)*0.55))
                        context.fill(Path(CGRect(x:px-bw/2,y:min(py,baseline),width:bw,height:max(1,abs(py-baseline)))),with:.color(d>0 ? .orange:palette.homeVisual.connectedColor.color))
                    }
                }
            } else {
                for series in 0...1{
                    let color=series==0 ? palette.homeVisual.connectedColor.color:Color.orange
                    var path=Path(),prev=false
                    for (i,p) in points.enumerated(){
                        guard let p else{prev=false;continue}
                        let px=x(i),py=y(series==0 ? p.0:p.1)
                        if prev {path.addLine(to:CGPoint(x:px,y:py))} else {path.move(to:CGPoint(x:px,y:py))}
                        context.fill(Path(ellipseIn:CGRect(x:px-2,y:py-2,width:4,height:4)),with:.color(color));prev=true
                    }
                    context.stroke(path,with:.color(color),style:.init(lineWidth:1.6,lineCap:.round,dash:series==0 ? []:[4,3]))
                }
            }
        }.accessibilityHidden(true).environment(\.layoutDirection,.leftToRight)
    }
}

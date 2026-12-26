import Foundation

// Traffic-specific strings, in the same seven languages as the rest of AvaRoute.
enum MacTrafficStrings {
    static func translate(_ language:AvaLanguage,_ en:String,_ fa:String)->String {
        let index:Int
        switch language {
        case .en:return en
        case .fa:return fa
        case .tr:index=0
        case .lrc:index=1
        case .ckb:index=2
        case .ru:index=3
        case .zhHans:index=4
        }
        guard let row=rows[en] else{return language.translate(en,fa)}
        return row[index]
    }
    private static let rows:[String:[String]]=[
        "Debug capture":["Hata ayıklama kaydı","ثبت دیباگ","تۆمارکردنی دیباگ","Отладочный замер","调试采集"],
        "Start and stop before disconnecting. This capture uses exact local counter deltas; automatic server comparison remains separate.":["Bağlantıyı kesmeden önce kaydı başlatıp durdurun. Kesin yerel sayaç farkları kullanılır; otomatik sunucu karşılaştırması ayrıdır.","قبل قطع اتصال، ثبت ره شروع و تموم کو. ای ثبت از اختلاف دقیق شمارنده مک استفاده مِکنه؛ مقایسه خودکار سرور جداس.","پێش پچڕانی پەیوەندی، تۆمار دەست پێ بکە و ڕایبگرە. جیاوازیی وردی ژمێرەری ناوخۆیی بەکاردێت؛ بەراوردی خۆکاری سێرڤەر جیاوازە.","Начните и завершите замер до отключения. Используются точные локальные дельты; автоматическое сравнение с сервером выполняется отдельно.","断开连接前开始并停止采集。使用本地计数器的精确差值；自动服务器比较是独立的。"],
        "Start local capture":["Yerel kaydı başlat","شروع ثبت محلی","دەستپێکردنی تۆماری ناوخۆیی","Начать локальный замер","开始本地采集"],
        "Stop capture":["Kaydı durdur","توقف ثبت","ڕاگرتنی تۆمار","Остановить замер","停止采集"],
        "Wait for a fresh local sample.":["Yeni yerel örneği bekleyin.","منتظر نمونه تازه مک بو.","چاوەڕوانی نموونەی نوێی ناوخۆیی بە.","Дождитесь свежего локального замера.","请等待新的本地样本。"],
        "Capture incomplete; only last verified bytes are shown. No server delta is calculated.":["Kayıt eksik; yalnız son doğrulanmış baytlar gösterilir. Sunucu farkı hesaplanmaz.","ثبت ناقصه؛ فقط بایت‌یا تاییدشده نشون داده می‌بون. اختلاف سرور حساب نِمبو.","تۆمار ناتەواوە؛ تەنیا دوایین بایتە پشتڕاستکراوەکان پیشان دەدرێن. جیاوازی سێرڤەر ناژمێردرێت.","Замер неполный; показаны только последние проверенные байты. Дельта сервера не рассчитывается.","采集不完整，仅显示最近验证的字节数。不计算服务器差值。"],
        "Capture start":["Kayıt başlangıcı","شروع ثبت","دەستپێکی تۆمار","Начало замера","采集开始"],
        "For manual comparison, enter exact cumulative server totals at the capture start and end, in bytes.":["Manuel karşılaştırma için başlangıç ve bitişteki tam kümülatif sunucu toplamlarını bayt olarak girin.","سی مقایسه دستی، مجموع تجمعی دقیق سرور تو شروع و پایان ثبت ره به بایت بزن.","بۆ بەراوردی دەستی، کۆی کەڵەکەبووی وردی سێرڤەر لە دەستپێک و کۆتایی تۆمار بە بایت بنووسە.","Для ручного сравнения введите точные накопленные значения сервера на начало и конец замера в байтах.","手动比较时，请输入采集开始与结束时服务器的精确累计字节数。"],
        "Starting server total (B)":["Başlangıç sunucu toplamı (B)","شمارنده شروع سرور (B)","کۆی سێرڤەر لە دەستپێک (B)","Начальный счётчик сервера (B)","服务器起始累计量 (B)"],
        "Ending server total (B)":["Bitiş sunucu toplamı (B)","شمارنده پایان سرور (B)","کۆی سێرڤەر لە کۆتایی (B)","Конечный счётчик сервера (B)","服务器结束累计量 (B)"],
        "Same account and exact capture interval":["Aynı hesap ve aynı kayıt aralığı","همان حساب و همون بازه ثبت","هەمان هەژمار و هەمان ماوەی تۆمار","Тот же аккаунт и точный интервал замера","同一账户及准确采集区间"],
        "Delete":["Sil","پاک کو","بسڕەوە","Удалить","删除"],
        "Edit":["Düzenle","ویرایش کو","دەستکاری","Изменить","编辑"],
        "Traffic monitor":["Trafik izleyici","پایش ترافیک","چاودێری ترافیک","Монитор трафика","流量监控"],
        "Only bytes counted by AvaRoute’s managed local proxy are measured, not all Mac traffic or encrypted tunnel overhead.":["Yalnız AvaRoute yerel proxy’sinin saydığı baytlar ölçülür; Mac’in tüm trafiği veya şifreli tünel ek yükü değil.","فقط بایت‌یا پراکسی محلی آواروت شمرده می‌بون، نه همه ترافیک مک یا سربار تونل رمزدار.","تەنیا بایتەکانی پرۆکسیی ناوخۆیی AvaRoute دەپێورێن، نە هەموو ترافیکی ماک یان سرباری تونێلی شفرەکراو.","Измеряются только байты локального прокси AvaRoute, а не весь трафик Mac и не накладные расходы шифрованного туннеля.","仅统计 AvaRoute 本地代理记录的字节，不包括 Mac 的全部流量或加密隧道开销。"],
        "Could not read or save traffic history. Existing data was not overwritten.":["Trafik geçmişi okunamadı veya kaydedilemedi. Mevcut verilerin üzerine yazılmadı.","تاریخچه ترافیک خوانده یا ذخیره نَبو. داده‌یا قبلی عوض نَبین.","مێژووی ترافیک نەخوێندرایەوە یان پاشەکەوت نەکرا. داتای پێشوو نەگۆڕدرا.","Не удалось прочитать или сохранить историю трафика. Существующие данные не перезаписаны.","无法读取或保存流量历史。现有数据未被覆盖。"],
        "Reset usage comparison":["Kullanım karşılaştırmasını sıfırla","ریست مقایسه حجم","بەراوردی بەکارهێنان سفر بکە","Сбросить сравнение расхода","重置用量比较"],
        "Reset comparison":["Karşılaştırmayı sıfırla","ریست مقایسه","بەراورد سفر بکە","Сбросить сравнение","重置比较"],
        "Reset failed":["Sıfırlama başarısız","ریست موفق نَبو","سفرکردن سەرکەوتوو نەبوو","Сброс не удался","重置失败"],
        "Delete only automatic matched traffic comparisons. Recorded local bytes and manual reports remain.":["Yalnız otomatik eşleşmiş karşılaştırmalar silinir; kaydedilmiş yerel baytlar ve manuel raporlar kalır.","فقط مقایسه‌یا خودکار پاک می‌بون؛ مصرف ثبت‌شده مک و گزارش‌یا دستی می‌مونن.","تەنیا بەراوردە هاوتاکانی خۆکار دەسڕدرێنەوە؛ بایتە ناوخۆییە تۆمارکراوەکان و ڕاپۆرتی دەستی دەمێننەوە.","Удаляются только автоматические сопоставления; локальные байты и ручные отчёты сохраняются.","仅删除自动匹配比较记录；本地字节历史和手动报告将保留。"],
        "Delete manual usage?":["Manuel kullanım silinsin mi?","گزارش دستی پاک بو؟","بەکارهێنانی دەستی بسڕدرێتەوە؟","Удалить ручной отчёт?","删除手动用量报告？"],
        "Automatic live monitoring":["Otomatik canlı izleme","پایش زنده خودکار","چاودێری زیندووی خۆکار","Автоматический мониторинг","自动实时监控"],
        "DNS-only mode has no reliable traffic counter.":["Yalnızca DNS modunda güvenilir trafik sayacı yoktur.","حالت فقط DNS شمارنده درست ترافیک نداره.","دۆخی تەنیا DNS ژمێرەری متمانەپێکراوی ترافیکی نییە.","В режиме только DNS нет надёжного счётчика трафика.","仅 DNS 模式没有可靠的流量计数器。"],
        "Local proxy monitor is live":["Yerel proxy izleyicisi etkin","پایش پراکسی محلی فعاله","چاودێری پرۆکسیی ناوخۆیی چالاکە","Мониторинг локального прокси активен","本地代理监控已启用"],
        "Waiting for a fresh local sample":["Yeni yerel örnek bekleniyor","منتظر نمونه تازه محلی","چاوەڕوانی نموونەی نوێی ناوخۆیی","Ожидание свежего локального замера","等待新的本地样本"],
        "Proxy disconnected":["Proxy bağlantısı kesik","پراکسی قطع بیه","پرۆکسی پەیوەندی پچڕاوە","Прокси отключён","代理已断开"],
        "Recorded duration":["Kaydedilen süre","مدت ثبت‌شده","ماوەی تۆمارکراو","Длительность записи","记录时长"],
        "Last local sample":["Son yerel örnek","آخرین نمونه مک","دوایین نموونەی ناوخۆیی","Последний локальный замер","最近本地样本"],
        "Local total since monitoring began":["İzleme başlangıcından beri yerel toplam","کل مصرف مک از شروع پایش","کۆی ناوخۆیی لە دەستپێکی چاودێری","Локальный итог с начала мониторинга","监控开始以来的本地总量"],
        "Previous data, not a current sample.":["Önceki veri, güncel örnek değil.","داده قبلی‌یه، نمونه الان نیه.","داتای پێشووە، نە نموونەی ئێستا.","Предыдущие данные, не текущий замер.","此前的数据，不是当前样本。"],
        "Counter reset or gap: recorded total may be incomplete.":["Sayaç sıfırlaması veya boşluk; kaydedilen toplam eksik olabilir.","وقفه یا ریست شمارنده؛ مصرف ثبت‌شده شاید کامل نباشه.","ژمێرەر سفر بووە یان بۆشایی هەیە؛ کۆی تۆمارکراو لەوانەیە ناتەواو بێت.","Сброс счётчика или пропуск: записанный итог может быть неполным.","计数器重置或中断：记录总量可能不完整。"],
        "No eligible HTTPS account":["Uygun HTTPS hesabı yok","حساب HTTPS قابل مقایسه نِیِه","هەژماری HTTPSی گونجاو نییە","Нет подходящей учётной записи HTTPS","没有符合条件的 HTTPS 账户"],
        "Reading server sample":["Sunucu örneği okunuyor","داره نمونه سرور ره می‌خونه","نموونەی سێرڤەر دەخوێندرێتەوە","Чтение замера сервера","正在读取服务器样本"],
        "Waiting for the second valid sample":["İkinci geçerli örnek bekleniyor","منتظر نمونه معتبر دوم","چاوەڕوانی دووەم نموونەی دروست","Ожидание второго достоверного замера","等待第二个有效样本"],
        "Live comparison active":["Canlı karşılaştırma etkin","مقایسه زنده فعاله","بەراوردی زیندوو چالاکە","Сравнение в реальном времени активно","实时比较已启用"],
        "Server sample is stale":["Sunucu örneği güncel değil","نمونه سرور قدیمی‌یه","نموونەی سێرڤەر کۆنە","Замер сервера устарел","服务器样本已过期"],
        "Server sample unavailable":["Sunucu örneği kullanılamıyor","نمونه سرور در دسترس نیه","نموونەی سێرڤەر بەردەست نییە","Замер сервера недоступен","无法获取服务器样本"],
        "Last valid server sample":["Son geçerli sunucu örneği","آخرین نمونه معتبر سرور","دوایین نموونەی دروستی سێرڤەر","Последний достоверный замер сервера","最近有效服务器样本"],
        "Last valid matched intervals only, not a current difference.":["Yalnız son geçerli eşleşmiş aralıklar; güncel fark değil.","فقط آخرین بازه‌یا معتبر، نه اختلاف الان.","تەنیا دوایین ماوە هاوتا دروستەکان، نە جیاوازیی ئێستا.","Только последние достоверные сопоставленные интервалы, не текущая разница.","仅显示最近有效的匹配区间，不是当前差异。"],
        "Local in matched intervals":["Eşleşmiş aralıklarda yerel kullanım","مک تو بازه‌یا مشترک","ناوخۆیی لە ماوە هاوتاکاندا","Локальный расход в сопоставленных интервалах","匹配区间的本地用量"],
        "Server in matched intervals":["Eşleşmiş aralıklarda sunucu kullanımı","سرور تو بازه‌یا مشترک","سێرڤەر لە ماوە هاوتاکاندا","Расход сервера в сопоставленных интервалах","匹配区间的服务器用量"],
        "Server − local difference":["Sunucu − yerel farkı","اختلاف سرور − مک","جیاوازی سێرڤەر − ناوخۆیی","Разница: сервер − локальный","差异：服务器 − 本地"],
        "Percentage difference":["Yüzde fark","درصد اختلاف","ڕێژەی سەدی جیاوازی","Разница в процентах","差异百分比"],
        "matched intervals":["eşleşmiş aralık","بازه معتبر","ماوەی هاوتا","сопоставленных интервалов","匹配区间"],
        "gaps":["boşluk","وقفه","بۆشایی","пропусков","次中断"],
        "Difference is unknown, not assumed zero.":["Fark bilinmiyor; sıfır sayılmaz.","اختلاف نامشخصه، صفر فرض نِمبو.","جیاوازی نەزانراوە، بە سفر دانانرێت.","Разница неизвестна, не считается нулевой.","差异未知，不假定为零。"],
        "60-day traffic history":["60 günlük trafik geçmişi","تاریخچه مصرف ۶۰ روزه","مێژووی ترافیکی ٦٠ ڕۆژ","История трафика за 60 дней","60 天流量历史"],
        "From":["Başlangıç","از تاریخ","لە بەرواری","С даты","开始日期"],
        "To":["Bitiş","تا تاریخ","تا بەرواری","По дату","结束日期"],
        "Today":["Bugün","امروز","ئەمڕۆ","Сегодня","今天"],
        "7 days":["7 gün","۷ روز","٧ ڕۆژ","7 дней","7 天"],
        "30 days":["30 gün","۳۰ روز","٣٠ ڕۆژ","30 дней","30 天"],
        "60 days":["60 gün","۶۰ روز","٦٠ ڕۆژ","60 дней","60 天"],
        "Export CSV":["CSV dışa aktar","خروجی CSV","CSV هەناردە بکە","Экспорт CSV","导出 CSV"],
        "Choose an inclusive range within the last 60 days.":["Son 60 gün içinden başlangıç ve bitiş dâhil bir aralık seçin.","یه بازه تو ۶۰ روز اخیر وَچین، تاریخ شروع قبل پایان باشه.","ماوەیەک لە ٦٠ ڕۆژی ڕابردوو بە هەردوو بەروارەکەوە هەڵبژێرە.","Выберите диапазон в пределах последних 60 дней включительно.","请选择最近 60 天内的日期范围（包含首尾日期）。"],
        "Unknown days are not zero. No subscription links, destinations or packet contents are stored.":["Bilinmeyen günler sıfır sayılmaz. Abonelik bağlantısı, hedef veya paket içeriği saklanmaz.","روزای نامشخص صفر نین. لینک اشتراک، مقصد یا محتوای ترافیک ذخیره نِمبو.","ڕۆژە نەزانراوەکان سفر نین. بەستەری ئابوونە، شوێنی مەبەست یان ناوەڕۆکی پاکەت هەڵناگیرێت.","Неизвестные дни не считаются нулевыми. Ссылки подписок, адреса назначения и содержимое пакетов не сохраняются.","未知日期不计为零。不保存订阅链接、目标地址或数据包内容。"],
        "All recorded local traffic":["Kaydedilen tüm yerel trafik","کل مصرف ثبت‌شده مک","هەموو ترافیکی ناوخۆیی تۆمارکراو","Весь записанный локальный трафик","所有已记录的本地流量"],
        "Upload in range":["Aralıkta yükleme","ارسال تو بازه","بارکردن لە ماوەکەدا","Отправлено за период","区间上传量"],
        "Download in range":["Aralıkta indirme","دریافت تو بازه","داگرتن لە ماوەکەدا","Получено за период","区间下载量"],
        "Total in range":["Aralık toplamı","مجموع تو بازه","کۆی ماوەکە","Всего за период","区间总量"],
        "Local vs server usage":["Yerel ve sunucu kullanımı","مصرف مک و سرور","بەکارهێنانی ناوخۆیی و سێرڤەر","Локальный расход и расход сервера","本地与服务器用量"],
        "Show difference chart":["Fark grafiğini göster","نمودار اختلاف ره نشون بده","هێڵکاری جیاوازی پیشان بدە","Показать график разницы","显示差异图表"],
        "Percentage is based on the sum of matched intervals. If local usage is zero, the percentage is undefined.":["Yüzde, eşleşmiş aralıkların toplamına dayanır. Yerel kullanım sıfırsa yüzde tanımsızdır.","درصد از مجموع بازه‌یا مشترک حساب می‌بو؛ وختی مصرف مک صفره، درصد نامشخصه.","ڕێژەی سەدی لە کۆی ماوە هاوتاکانەوە دەژمێردرێت. ئەگەر بەکارهێنانی ناوخۆیی سفر بێت، ڕێژەکە دیاری ناکرێت.","Процент рассчитан по сумме сопоставленных интервалов. При нулевом локальном расходе процент не определён.","百分比基于匹配区间的总量计算。本地用量为零时，百分比无定义。"],
        "No valid matched intervals in this range. Difference is unknown, not zero.":["Bu aralıkta geçerli eşleşmiş örnek yok. Fark bilinmiyor, sıfır değil.","تو ای بازه نمونه مشترک معتبر نیه. اختلاف نامشخصه، نه صفر.","لەم ماوەیەدا هیچ نموونەی هاوتای دروست نییە. جیاوازی نەزانراوە، نە سفر.","В этом диапазоне нет достоверных сопоставленных интервалов. Разница неизвестна, не нулевая.","此区间暂无有效匹配记录。差异未知，不是零。"],
        "Matched windows only, not all daily usage. Shared accounts, routing, reporting delay and protocol overhead can cause differences; not a billing verdict.":["Yalnız eşleşmiş aralıklar, tüm günlük kullanım değil. Ortak hesaplar, yönlendirme, raporlama gecikmesi ve protokol ek yükü fark yaratabilir; fatura kararı değildir.","فقط بازه‌یا مشترک، نه کل مصرف روز. حساب مشترک، مسیریابی، دیرکرد گزارش و سربار پروتکل ممکنه اختلاف ایجاد کنن؛ نتیجه قطعی صورت‌حساب نیه.","تەنیا ماوە هاوتاکان، نە هەموو بەکارهێنانی ڕۆژانە. هەژماری هاوبەش، ڕێڕەو، دواکەوتنی ڕاپۆرت و سرباری پرۆتۆکۆڵ دەتوانن جیاوازی دروست بکەن؛ بڕیاری پسووڵە نییە.","Только сопоставленные интервалы, не весь день. Общие аккаунты, маршрутизация, задержки отчётов и расходы протокола могут вызывать разницу; это не окончательный расчёт оплаты.","仅比较匹配时段，而非全天用量。共享账户、路由、报告延迟和协议开销可能导致差异；这不是计费结论。"],
        "Local usage":["Yerel kullanım","مصرف مک","بەکارهێنانی ناوخۆیی","Локальный расход","本地用量"],
        "Matched local":["Eşleşmiş yerel","مک مشترک","ناوخۆیی هاوتا","Локальный сопоставленный","匹配本地用量"],
        "Matched server":["Eşleşmiş sunucu","سرور مشترک","سێرڤەری هاوتا","Серверный сопоставленный","匹配服务器用量"],
        "Difference":["Fark","اختلاف","جیاوازی","Разница","差异"],
        "Server usage":["Sunucu kullanımı","مصرف سرور","بەکارهێنانی سێرڤەر","Расход сервера","服务器用量"],
        "Manual server usage":["Manuel sunucu kullanımı","مصرف دستی سرور","بەکارهێنانی دەستی سێرڤەر","Ручной расход сервера","手动服务器用量"],
        "Enter combined upload and download for one day or the exact selected range, not a remaining quota or lifetime counter.":["Bir gün veya seçilen tam aralık için yükleme ve indirme toplamını girin; kalan kotayı veya ömür boyu sayacı değil.","مجموع ارسال و دریافت یه روز یا کل بازه ره بزن؛ نه حجم باقی‌مونده یا شمارنده همیشگی.","کۆی بارکردن و داگرتنی یەک ڕۆژ یان ماوەی هەڵبژێردراو بنووسە؛ نە بەشی ماوە یان ژمێرەری هەمیشەیی.","Введите сумму отправки и получения за день или выбранный диапазон, не остаток квоты или общий счётчик за всё время.","请输入一天或准确区间的上传加下载总量，而非剩余配额或累计计数器。"],
        "Exact selected range":["Seçilen tam aralık","کل همین بازه","هەموو ماوەی هەڵبژێردراو","Точный выбранный диапазон","完整所选区间"],
        "Date":["Tarih","تاریخ","بەروار","Дата","日期"],
        "Usage":["Kullanım","مصرف","بەکارهێنان","Расход","用量"],
        "Unit":["Birim","واحد","یەکە","Единица","单位"],
        "Same account, same dates and all recorded local traffic":["Aynı hesap, aynı tarihler ve kaydedilen tüm yerel trafik","همان حساب، همان تاریخ‌یا و تمام مصرف ثبت‌شده مک","هەمان هەژمار، هەمان بەروار و هەموو ترافیکی ناوخۆیی تۆمارکراو","Тот же аккаунт, те же даты и весь записанный локальный трафик","同一账户、同一日期范围及所有已记录的本地流量"],
        "Save manual report":["Manuel raporu kaydet","گزارش دستی ره ذخیره کو","ڕاپۆرتی دەستی پاشەکەوت بکە","Сохранить ручной отчёт","保存手动报告"],
        "Check the amount and date range.":["Miktarı ve tarih aralığını kontrol edin.","مقدار مصرف و بازه تاریخ ره چک کو.","بڕ و ماوەی بەروار بپشکنە.","Проверьте объём и диапазон дат.","请检查用量和日期范围。"],
        "Estimated difference":["Tahmini fark","اختلاف تخمینی","جیاوازیی خەمڵێندراو","Приблизительная разница","估计差异"],
        "Scope or local samples not confirmed":["Kapsam veya yerel örnekler doğrulanmadı","محدوده یا نمونه‌یا مک تایید نَبین","سنوور یان نموونە ناوخۆییەکان پشتڕاست نەکرانەوە","Охват или локальные замеры не подтверждены","范围或本地样本未确认"],
        "Manual daily and exact-range values are independent. They never add together or replace the automatic comparison.":["Manuel günlük ve tam aralık değerleri birbirinden bağımsızdır. Birbirine eklenmez ve otomatik karşılaştırmanın yerine geçmez.","مقدار روزانه و کل بازه مستقلن؛ با هم جمع نِمبون و جای مقایسه خودکار ره نِگیرن.","بڕە دەستییە ڕۆژانەکان و ماوە تەواوەکان سەربەخۆن؛ کۆ ناکرێنەوە و شوێنی بەراوردی خۆکار ناگرنەوە.","Ручные суточные и интервальные значения независимы, не суммируются и не заменяют автоматическое сравнение.","手动每日用量和完整区间用量相互独立，不相加，也不替代自动比较。"],
        "Report saved":["Rapor kaydedildi","گزارش ذخیره بیه","ڕاپۆرت پاشەکەوت کرا","Отчёт сохранён","报告已保存"],
        "Could not save report":["Rapor kaydedilemedi","گزارش ذخیره نَبو","ڕاپۆرت پاشەکەوت نەکرا","Не удалось сохранить отчёт","无法保存报告"]
    ]
}

import Foundation

@main
struct AvaLanguageChecks {
    static func main() {
        precondition(AvaLanguage.allCases.map(\.rawValue) == ["en", "fa", "tr", "lrc", "ckb", "ru", "zh-Hans"])
        precondition(AvaLanguage.allCases.filter(\.isRTL).map(\.rawValue) == ["fa", "lrc", "ckb"])
        precondition(AvaLanguage.resolved(saved: "", legacyPersian: true) == .fa)
        precondition(AvaLanguage.resolved(saved: "", legacyPersian: false) == .en)
        precondition(AvaLanguage.resolved(saved: "invalid", legacyPersian: true) == .fa)
        precondition(AvaLanguage.resolved(saved: "zh-Hans", legacyPersian: true) == .zhHans)
        precondition(AvaLanguage.en.translate("Language", "زبان") == "Language")
        precondition(AvaLanguage.fa.translate("Language", "زبان") == "زبان")
        precondition(AvaLanguage.tr.translate("Language", "زبان") == "Dil")
        precondition(AvaLanguage.lrc.translate("Language", "زبان") == "زوون")
        precondition(AvaLanguage.ckb.translate("Language", "زبان") == "زمان")
        precondition(AvaLanguage.ru.translate("Language", "زبان") == "Язык")
        precondition(AvaLanguage.zhHans.translate("Language", "زبان") == "语言")
        for (en, values) in AvaLanguageCatalog.entries {
            precondition(!en.isEmpty && values.count == 5 && values.allSatisfy{ !$0.isEmpty }, "Incomplete: \(en)")
        }
        // Untranslated future diagnostic remains actionable in English rather than displaying a wrong message.
        for lang in AvaLanguage.allCases where lang != .fa {
            precondition(lang.translate("unregistered fixture-only diagnostic 123456", "تست") == "unregistered fixture-only diagnostic 123456")
        }
        // Brand changes do not break legacy localized message keys.
        precondition(AvaLanguage.ru.translate("The network changed. AvaRoute restored the previous DNS settings.", "") ==
            "Сеть изменилась. AvaRoute восстановил прежние настройки DNS.")
        precondition(AvaLanguage.ckb.countryName("DE", english:"Germany", persian:"آلمان").isEmpty == false)
        print("PASS: seven languages, migration, RTL, catalog shape, lookup and English fallback (\(AvaLanguageCatalog.entries.count) exact terms)")
    }
}

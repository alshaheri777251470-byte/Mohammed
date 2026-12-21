# خارطة التحويل المستقبلي إلى تطبيق iOS أصلي (Capacitor) — نظام مرتكز

> **ملاحظة مهمة:** هذه الوثيقة خطة معمارية فقط للتوسع المستقبلي؛ التطبيق الحالي يعمل كتطبيق ويب تقدمي (**PWA**) مستقل عبر Safari على iPhone دون ملفات Capacitor وهمية داخل المشروع.

## 1. جاهزية البنية الحالية للتغليف عبر Capacitor
التطبيق مبني بـ **React 19 + Vite 8 + TypeScript + Tailwind CSS v4** كواجهة عميل بالكامل دون خادم إلزامي، مع طبقة تخزين وتشفير مفصولة مسبقاً في وحدات مستقلة، مما يجعل نقله لاحقاً إلى **iOS Native App (App Store أو TestFlight)** عبر Capacitor عملياً ومنظماً دون إعادة كتابة واجهات المستخدم أو منطق العمل.

## 2. خريطة استبدال المحوّلات المحلية بنظائرها الأصلية في iOS

| الوحدة الحالية (PWA) | الدور الحالي | البديل الأصلي المستقبلي في iOS (Capacitor) | سبب الترقية |
| :--- | :--- | :--- | :--- |
| `src/storage/vaultStorage.ts` | قاعدة البيانات الأساسية (`IndexedDB v4` - `SharnamahVaultDB`) والترحيل والتشفير (`AES-256-GCM`) | `@capacitor-community/sqlite` (مع دعم SQLCipher إن لزم) مع أداة ترحيل تلقائي من JSON/ZIP | عزل كامل عن تنظيف Safari/WebKit ومساحة غير مقيدة بسياسات المتصفح المؤقتة |
| `src/storage/opfsStorage.ts` | تخزين المرفقات والصور الثقيلة محلياً في `OPFS` | `@capacitor/filesystem` داخل مجلد `Directory.Data` | حفظ الملفات فعلياً في نظام ملفات iOS مع حماية من التفريغ التلقائي |
| مفاتيح التشفير / البصمة (`src/utils/biometricAuth.ts`) | WebAuthn (`Face ID` / `Touch ID` ضمن نطاق HTTPS) | إضافة Keychain أصلية + `@aparajita/capacitor-biometric-auth` (أو مكافئ موثق) | تخزين آمن في **iOS Keychain / Secure Enclave** مستقل عن نطاق المتصفح |
| `src/utils/zipBackup.ts` و `src/utils/exporters.ts` | إنشاء حزم ZIP/JSON المشفرة ومشاركتها عبر `Web Share API` | `@capacitor/share` + `@capacitor/filesystem` + `Document Picker` | حفظ مباشر ومستقر إلى «ملفاتي» / iCloud Drive ومشاركة الملفات الكبيرة بسلاسة |
| `src/utils/pwaUpdateManager.ts` | إدارة تحديثات `Service Worker` وعزل الكاش | تحديثات App Store / TestFlight + آلية ترحيل مخطط قاعدة البيانات عند بدء التشغيل | تحديثات مستقرة دون اعتماد على دورة حياة Service Worker |

## 3. متطلبات التنفيذ عند الانتقال لاحقاً
1. إنشاء مشروع Capacitor على جهاز macOS مع **Xcode** وحساب Apple Developer (أو التثبيت المحلي للتطوير).
2. ربط مخرجات البناء الحالية (`dist/`) مباشرة كـ `webDir` في إعدادات Capacitor.
3. الاحتفاظ بمخطط `MortakizState` وصيغة أرشيف `MortakizZipBackup` (`manifest.json` + `database.json`/`database.enc.json` + `settings.json`/`settings.enc.json` + `attachments/`) لتمكين الترحيل الفوري بنقرة واحدة من نسخة PWA الاحتياطية إلى التطبيق الأصلي.
4. عدم المساس بأي سجل أو معرف (`id`) عند الترحيل عبر تمرير كل البيانات من `migrateStateSafely` وفحص بصمات SHA-256 وتطابق `recordsCount`.

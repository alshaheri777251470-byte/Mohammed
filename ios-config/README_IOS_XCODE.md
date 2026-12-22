# تغليف نظام مرتكز كتطبيق iOS Native عبر Capacitor

> **ملاحظة:** إنشاء وتوقيع تطبيق iOS الأصلي (`.ipa`) يتطلب جهاز **macOS + Xcode + Node.js 24+** وحساب Apple Developer (لا يمكن تنفيذ `npx cap add ios` أو `xcodebuild` داخل بيئة Linux السحابية).

## خطوات البناء على macOS (3 أوامر فقط)

1. تثبيت الاعتمادات وبناء الويب:
   ```bash
   npm install && npm run build
   ```
2. إنشاء مشروع iOS الأصلي ومزامنة الإضافات (`@capacitor-community/sqlite`, `@capacitor/filesystem`, `@capacitor/share`):
   ```bash
   npx cap add ios && npx cap sync ios
   ```
3. فتح المشروع في Xcode:
   ```bash
   npx cap open ios
   ```

## إعدادات Xcode المطلوبة
- انسخ القيم الموجودة في `ios-config/Info.plist.patch.xml` إلى `ios/App/App/Info.plist` لإظهار مجلد **«مرتكز»** في تطبيق **الملفات (Files)** وتفعيل **Face ID** وحاوية **iCloud Drive**.
- فعّل Capability: **iCloud → iCloud Documents** (`iCloud.com.mortakiz.sharnamah`) و **Keychain Sharing** وفق `ios-config/Mortakiz.entitlements`.
- عند التشغيل الأول على iPhone، يعمل محرك **SQLite Native + Keychain** تلقائياً، وينقل جميع البيانات دون الاعتماد على Safari Storage، ويحفظ تلقائياً آخر **5 نسخ ZIP مشفرة AES-GCM** في مجلد «مرتكز».

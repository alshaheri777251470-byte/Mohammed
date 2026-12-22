// Capacitor configuration for wrapping Mortakiz as a native iOS / Android app.
// In native iOS builds, @capacitor-community/sqlite stores the database directly
// inside iOS Application Support / Library (isolated from Safari, localStorage, and WebView Cache)
// and integrates with Apple Keychain for storing the database encryption key.

const capacitorConfig = {
  appId: 'com.mortakiz.sharnamah',
  appName: 'مرتكز العزلة',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    iosScheme: 'capacitor',
  },
  plugins: {
    CapacitorSQLite: {
      iosDatabaseLocation: 'Library/CapacitorDatabase',
      iosIsEncryption: true,
      iosKeychainPrefix: 'mortakiz_sqlite_v1',
      iosBiometric: {
        biometricAuth: false,
        biometricTitle: 'فتح قاعدة بيانات مرتكز',
      },
      androidIsEncryption: true,
      androidBiometric: {
        biometricAuth: false,
        biometricTitle: 'فتح قاعدة بيانات مرتكز',
      },
    },
  },
};

export default capacitorConfig;

const fs = require('fs');
const path = require('path');

const manifestPath = path.join(
  __dirname,
  'android',
  'app',
  'src',
  'main',
  'AndroidManifest.xml'
);

if (!fs.existsSync(manifestPath)) {
  console.error('AndroidManifest.xml not found yet. Run npx cap add android first.');
  process.exit(1);
}

let xml = fs.readFileSync(manifestPath, 'utf8');

const requiredPermissions = [
  '<uses-permission android:name="android.permission.INTERNET" />',
  '<uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />',
  '<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />',
  '<uses-permission android:name="android.permission.ACCESS_BACKGROUND_LOCATION" />',
  '<uses-permission android:name="android.permission.FOREGROUND_SERVICE" />',
  '<uses-permission android:name="android.permission.FOREGROUND_SERVICE_LOCATION" />',
  '<uses-permission android:name="android.permission.WAKE_LOCK" />',
  '<uses-permission android:name="android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS" />',
  '<uses-permission android:name="android.permission.POST_NOTIFICATIONS" />'
];

const missing = requiredPermissions.filter((perm) => {
  const match = perm.match(/android:name="([^"]+)"/);
  return match && !xml.includes(match[1]);
});

if (missing.length > 0) {
  xml = xml.replace('</manifest>', `    ${missing.join('\n    ')}\n</manifest>`);
  fs.writeFileSync(manifestPath, xml, 'utf8');
  console.log('Injected 24h Background Geolocation permissions into AndroidManifest.xml');
} else {
  console.log('All 24h permissions already present.');
}

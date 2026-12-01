// Build the installer with:  npm run dist:win
// The default update address is a local test server (npm run serve-updates).
// For a real address:  set UPDATE_URL=https://your-server/updates/  before building,
// or set it later inside the app with  /update url <address>
const url = process.env.UPDATE_URL || 'http://localhost:8099/';

module.exports = {
  appId: 'com.ahmedgraja.taskprogress',
  productName: 'Task Progress',
  directories: { output: 'dist' },
  files: ['main.js', 'preload.js', 'sync-relay.js', 'widget.html', 'widget-preload.js', 'app/**/*', 'build/icon.png'],
  publish: [{ provider: 'generic', url }],
  // keep only the languages the app is used in (saves about 35 MB)
  electronLanguages: ['en-US', 'it', 'fr', 'ar'],
  extraFiles: [{ from: 'build/README-WINDOWS.txt', to: 'README-WINDOWS.txt' }],
  win: { target: [{ target: 'nsis', arch: ['x64'] }], icon: 'build/icon.ico', artifactName: 'TaskProgress-${version}-win-${arch}.${ext}' },
  nsis: {
    artifactName: 'TaskProgress-Setup-${version}.${ext}',
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    createDesktopShortcut: true,
    createStartMenuShortcut: true,
    deleteAppDataOnUninstall: false
  },
  linux: { target: ['AppImage'], icon: 'build/icon.png', category: 'Office' },
  mac: { target: ['dmg'], icon: 'build/icon.png', category: 'public.app-category.productivity' }
};

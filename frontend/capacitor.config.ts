/// <reference types="@capacitor-firebase/authentication" />
import type { CapacitorConfig } from '@capacitor/cli'

// The two existing store listings use different IDs. Sync each platform explicitly.
const android = process.argv.includes('android')

const config: CapacitorConfig = {
  appId: android ? 'com.hsklearner.app' : 'app.hskflashcards.mobile',
  appName: 'HSK Learner',
  webDir: 'dist',
  // Keep both WebView origins stable across upgrades for guest data and Firebase sessions.
  server: { hostname: 'localhost', iosScheme: 'capacitor', androidScheme: 'https' },
  ios: { scheme: 'App', backgroundColor: '#e8e8e8', contentInset: 'never' },
  plugins: {
    ...(android && { SystemBars: { insetsHandling: 'css', initialViewportFitValueHint: 'cover' } }),
    FirebaseAuthentication: {
      providers: ['apple.com', 'google.com'],
      // The JS SDK owns the session used by Firestore.
      skipNativeAuth: true,
    },
  },
  experimental: {
    ios: {
      spm: {
        swiftToolsVersion: '6.1',
        packageOptions: { '@capacitor-firebase/authentication': { symlink: true } },
        packageTraits: { '@capacitor-firebase/authentication': ['Google'] },
      },
    },
  },
}

export default config

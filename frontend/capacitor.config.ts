/// <reference types="@capacitor-firebase/authentication" />
import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'app.hskflashcards.mobile',
  appName: 'HSK Learner',
  webDir: 'dist',
  // Keep the WebKit origin stable across upgrades for guest data and Firebase sessions.
  server: { hostname: 'localhost', iosScheme: 'capacitor' },
  ios: { scheme: 'App', backgroundColor: '#e8e8e8', contentInset: 'never' },
  plugins: {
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

import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'net.hanar.app',
  appName: 'Hanar',
  webDir: 'public',
  server: {
    url: 'https://www.hanar.net/?platform=app&from=app',
    cleartext: false,
    allowNavigation: ['hanar.net', 'www.hanar.net'],
  },
  android: {
    appendUserAgent: 'HanarNativeApp',
    allowMixedContent: false,
    backgroundColor: '#FFFFFF',
  },
  ios: {
    appendUserAgent: 'HanarNativeApp',
    backgroundColor: '#FFFFFF',
  },
  plugins: {
    PushNotifications: {
      presentationOptions: ['badge', 'sound', 'alert'],
    },
    SplashScreen: {
      launchShowDuration: 1500,
      launchAutoHide: true,
      backgroundColor: '#FFFFFF',
      showSpinner: false,
    },
    StatusBar: {
      style: 'LIGHT',
      backgroundColor: '#FFFFFF',
      overlaysWebView: false,
    },
  },
};

export default config;

import type { CapacitorConfig } from "@capacitor/cli";

// appId = identifiant Play Store : ne plus le changer après la première
// publication. Doit rester égal à applicationId (android/app/build.gradle).
// webDir pointe sur le build mobile isolé (voir vite.config.mobile.ts /
// AppMobile.tsx), pas le site web complet.
const config: CapacitorConfig = {
  appId: "com.simhorizon.sya",
  appName: "SIMHORIZON",
  webDir: "dist-mobile",
};

export default config;

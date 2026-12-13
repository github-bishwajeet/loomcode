import type { TokenCache } from "@clerk/expo";
import * as SecureStore from "expo-secure-store";

/** Persist Clerk session tokens on device. */
export const tokenCache: TokenCache = {
  async getToken(key) {
    try {
      return await SecureStore.getItemAsync(key);
    } catch {
      return null;
    }
  },
  async saveToken(key, value) {
    try {
      await SecureStore.setItemAsync(key, value);
    } catch {}
  },
};

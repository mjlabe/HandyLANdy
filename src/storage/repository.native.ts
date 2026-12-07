import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { createProfileRepository } from './profiles';

export const profileRepository = createProfileRepository(AsyncStorage, {
  getItem: (key) => SecureStore.getItemAsync(key),
  setItem: (key, value, backgroundAccessible) =>
    SecureStore.setItemAsync(key, value, {
      keychainAccessible: backgroundAccessible
        ? SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY
        : SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
    }),
  removeItem: (key) => SecureStore.deleteItemAsync(key),
});

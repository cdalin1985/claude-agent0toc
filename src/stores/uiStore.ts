import { create } from 'zustand';

interface UIState {
  isOffline: boolean;
  setIsOffline: (v: boolean) => void;
}

export const useUIStore = create<UIState>((set) => ({
  isOffline: typeof navigator !== 'undefined' ? !navigator.onLine : false,
  setIsOffline: (isOffline) => set({ isOffline }),
}));

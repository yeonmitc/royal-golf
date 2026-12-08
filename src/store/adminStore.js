// src/store/adminStore.js
import { create } from 'zustand';

const STORAGE_KEY = 'royal_admin_session_v1';

function nowMs() {
  return Date.now();
}

function clearSession() {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}

export const useAdminStore = create((set, get) => ({
  isAdmin: false,
  expiresAt: 0,
  adminPassword: '',

  // UI state
  loginModalOpen: false,
  openLoginModal: () => set({ loginModalOpen: true }),
  closeLoginModal: () => set({ loginModalOpen: false }),

  setSession: (expiresAt, password) => {
    const exp = Number(expiresAt || 0);
    if (!exp || exp <= nowMs() || !password) {
      clearSession();
      set({ isAdmin: false, expiresAt: 0, adminPassword: '' });
      return;
    }
    clearSession();
    set({ isAdmin: true, expiresAt: exp, adminPassword: password });
  },

  logout: () => {
    clearSession();
    set({ isAdmin: false, expiresAt: 0, adminPassword: '', loginModalOpen: false });
  },

  // true/false only, and auto-expire
  isAuthorized: () => {
    const { isAdmin, expiresAt, adminPassword } = get();
    if (!isAdmin || !adminPassword) return false;
    if (!expiresAt || expiresAt <= nowMs()) {
      clearSession();
      set({ isAdmin: false, expiresAt: 0, adminPassword: '' });
      return false;
    }
    return true;
  },
}));

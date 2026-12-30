/**
 * WalkTheWorld V2 — Google Sign-In & Per-Account Saved Settings Manager
 *
 * Uses official Google Identity Services (GIS) ("Sign in with Google") with instant
 * cross-version compatibility (`walktheworld_google_user` shared with Classic!).
 * Automatically persists & restores ALL user settings per Google account and exposes
 * your Google profile picture for your 3D avatar's face!
 */

import { STORAGE_KEYS } from './config.js?v=6';

function decodeJwtPayload(token) {
  try {
    const parts = String(token || '').split('.');
    if (parts.length < 2) return null;
    const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const jsonStr = decodeURIComponent(
      atob(pad)
        .split('')
        .map((c) => '%' + ('00' + c.charCodeAt(0).toString(16)).slice(-2))
        .join('')
    );
    return JSON.parse(jsonStr);
  } catch {
    return null;
  }
}

export class GoogleAuthManagerV2 {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;
    this.clientId = this._loadClientId();
    this.user = this._loadUser();
    this._gisLoaded = false;
    this._gisLoadingPromise = null;
    this._gisInitId = '';
  }

  _loadClientId() {
    try {
      const qs = new URLSearchParams(window.location.search);
      const fromUrl = (qs.get('googleClientId') || '').trim();
      if (fromUrl) {
        localStorage.setItem(STORAGE_KEYS.GOOGLE_CLIENT_ID, fromUrl);
        return fromUrl;
      }
      return (localStorage.getItem(STORAGE_KEYS.GOOGLE_CLIENT_ID) || '').trim();
    } catch {
      return '';
    }
  }

  _loadUser() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.GOOGLE_USER);
      if (!raw) return null;
      const u = JSON.parse(raw);
      return u && (u.name || u.email) ? u : null;
    } catch {
      return null;
    }
  }

  _saveUser(user) {
    this.user = user;
    try {
      if (user) localStorage.setItem(STORAGE_KEYS.GOOGLE_USER, JSON.stringify(user));
      else localStorage.removeItem(STORAGE_KEYS.GOOGLE_USER);
    } catch {}
    this.callbacks.onAuthChange?.(this.user);
  }

  isSignedIn() {
    return Boolean(this.user);
  }

  getUser() {
    return this.user;
  }

  hasClientId() {
    return Boolean(this.clientId && this.clientId.includes('.apps.googleusercontent.com'));
  }

  setClientId(rawId) {
    this.clientId = String(rawId || '').trim();
    this._gisInitId = '';
    try {
      if (this.clientId) localStorage.setItem(STORAGE_KEYS.GOOGLE_CLIENT_ID, this.clientId);
      else localStorage.removeItem(STORAGE_KEYS.GOOGLE_CLIENT_ID);
    } catch {}
    this.callbacks.onAuthChange?.(this.user);
  }

  getAccountKey() {
    const id = this.user?.sub || this.user?.email || '';
    return id ? `${STORAGE_KEYS.ACCOUNT_SETTINGS_PREFIX}${id}` : '';
  }

  saveAccountSettings(settingsObj) {
    const key = this.getAccountKey();
    if (!key) return;
    try {
      localStorage.setItem(key, JSON.stringify({ ...settingsObj, savedAt: Date.now() }));
    } catch {}
  }

  loadAccountSettings() {
    const key = this.getAccountKey();
    if (!key) return null;
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }

  async ensureGisLoaded() {
    if (this._gisLoaded && window.google?.accounts?.id) return true;
    if (this._gisLoadingPromise) return this._gisLoadingPromise;
    this._gisLoadingPromise = new Promise((resolve) => {
      if (window.google?.accounts?.id) {
        this._gisLoaded = true;
        resolve(true);
        return;
      }
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.async = true;
      s.defer = true;
      s.onload = () => {
        this._gisLoaded = Boolean(window.google?.accounts?.id);
        resolve(this._gisLoaded);
      };
      s.onerror = () => resolve(false);
      document.head.appendChild(s);
    });
    return this._gisLoadingPromise;
  }

  async renderSignInButton(containerEl) {
    if (!containerEl || !this.hasClientId()) return false;
    const ok = await this.ensureGisLoaded();
    if (!ok || !window.google?.accounts?.id) return false;
    if (this._gisInitId !== this.clientId) {
      window.google.accounts.id.initialize({
        client_id: this.clientId,
        callback: (resp) => {
          const p = decodeJwtPayload(resp?.credential);
          if (!p) return;
          this._saveUser({
            sub: p.sub || p.email,
            name: p.name || p.given_name || 'Explorer',
            email: p.email || '',
            picture: p.picture || '',
          });
        },
      });
      this._gisInitId = this.clientId;
    }
    containerEl.innerHTML = '';
    window.google.accounts.id.renderButton(containerEl, {
      theme: 'filled_black',
      size: 'large',
      shape: 'pill',
      width: 260,
    });
    return true;
  }

  signOut() {
    try { window.google?.accounts?.id?.disableAutoSelect?.(); } catch {}
    this._saveUser(null);
  }
}

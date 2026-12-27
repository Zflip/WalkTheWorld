/**
 * WalkTheWorld — Google Account Sign-In Manager
 *
 * Supports official Google Identity Services (GIS) Sign-In ("Continue with Google")
 * plus automatic Supabase Google OAuth fallback if a Supabase project is connected.
 * Persists verified Google profile (name, email, avatar picture) in localStorage and
 * syncs seamlessly with your Multiplayer profile & top HUD account pill.
 */

import { DEFAULT_GOOGLE_CLIENT_ID, STORAGE_KEYS } from './config.js?v=70';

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

export class GoogleAuthManager {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;
    this.clientId = this._loadClientId();
    this.user = this._loadUser();
    this._gisLoaded = false;
    this._gisLoadingPromise = null;
    this._gisInitializedFor = '';

    // Parse Supabase Google OAuth callback hash if returning from Google OAuth redirect
    this._checkOAuthRedirectHash();
  }

  _loadClientId() {
    try {
      const params = new URLSearchParams(window.location.search);
      const fromUrl = (params.get('googleClientId') || '').trim();
      if (fromUrl) {
        localStorage.setItem(STORAGE_KEYS.GOOGLE_CLIENT_ID, fromUrl);
        return fromUrl;
      }
      const saved = (localStorage.getItem(STORAGE_KEYS.GOOGLE_CLIENT_ID) || '').trim();
      if (saved) return saved;
    } catch {}
    return DEFAULT_GOOGLE_CLIENT_ID || '';
  }

  _loadUser() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.GOOGLE_USER);
      if (!raw) return null;
      const u = JSON.parse(raw);
      if (u && (u.name || u.email)) return u;
    } catch {}
    return null;
  }

  _saveUser(user) {
    this.user = user;
    try {
      if (user) {
        localStorage.setItem(STORAGE_KEYS.GOOGLE_USER, JSON.stringify(user));
      } else {
        localStorage.removeItem(STORAGE_KEYS.GOOGLE_USER);
      }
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
    const clean = String(rawId || '').trim();
    this.clientId = clean;
    this._gisInitializedFor = '';
    try {
      if (clean) localStorage.setItem(STORAGE_KEYS.GOOGLE_CLIENT_ID, clean);
      else localStorage.removeItem(STORAGE_KEYS.GOOGLE_CLIENT_ID);
    } catch {}
    this.callbacks.onAuthChange?.(this.user);
  }

  /**
   * Lazy-load official Google Identity Services client library on demand.
   */
  loadGisScript() {
    if (window.google?.accounts?.id) {
      this._gisLoaded = true;
      return Promise.resolve(true);
    }
    if (this._gisLoadingPromise) return this._gisLoadingPromise;

    this._gisLoadingPromise = new Promise((resolve) => {
      const existing = document.querySelector('script[data-wtw-gis="1"]');
      if (existing) {
        existing.addEventListener('load', () => {
          this._gisLoaded = Boolean(window.google?.accounts?.id);
          resolve(this._gisLoaded);
        });
        existing.addEventListener('error', () => resolve(false));
        return;
      }
      const script = document.createElement('script');
      script.src = 'https://accounts.google.com/gsi/client';
      script.async = true;
      script.defer = true;
      script.dataset.wtwGis = '1';
      script.onload = () => {
        this._gisLoaded = Boolean(window.google?.accounts?.id);
        resolve(this._gisLoaded);
      };
      script.onerror = () => resolve(false);
      document.head.appendChild(script);
    });
    return this._gisLoadingPromise;
  }

  async _ensureGisInitialized() {
    if (!this.hasClientId()) return false;
    const ok = await this.loadGisScript();
    if (!ok || !window.google?.accounts?.id) return false;
    if (this._gisInitializedFor === this.clientId) return true;

    window.google.accounts.id.initialize({
      client_id: this.clientId,
      callback: (resp) => this._handleCredentialResponse(resp),
      auto_select: false,
      cancel_on_tap_outside: true,
    });
    this._gisInitializedFor = this.clientId;
    return true;
  }

  _handleCredentialResponse(response) {
    const payload = decodeJwtPayload(response?.credential);
    if (!payload) {
      this.callbacks.onError?.('Google sign-in returned an invalid token. Please try again.');
      return;
    }
    const user = {
      sub: String(payload.sub || ''),
      name: String(payload.name || payload.given_name || payload.email || 'Google Explorer').slice(0, 32),
      givenName: String(payload.given_name || payload.name || '').slice(0, 20),
      email: String(payload.email || ''),
      picture: String(payload.picture || ''),
      provider: 'google',
      signedInAt: Date.now(),
    };
    this._saveUser(user);
  }

  /**
   * Render the official Google Sign-In button into a DOM container when a Google OAuth Client ID is set.
   */
  async renderGoogleButton(containerEl) {
    if (!containerEl) return false;
    containerEl.innerHTML = '';
    if (!this.hasClientId()) return false;

    const ok = await this._ensureGisInitialized();
    if (!ok) return false;

    try {
      window.google.accounts.id.renderButton(containerEl, {
        type: 'standard',
        theme: 'filled_black',
        size: 'large',
        text: 'continue_with',
        shape: 'pill',
        width: 280,
      });
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Trigger Google Sign-In via Google Identity Services OR connected Supabase Google OAuth.
   */
  async triggerSignIn(supabaseUrl = '') {
    if (this.hasClientId()) {
      const ok = await this._ensureGisInitialized();
      if (ok && window.google?.accounts?.id) {
        window.google.accounts.id.prompt();
        return { started: true, method: 'gis' };
      }
      return { started: false, reason: 'gis_failed' };
    }

    const cleanSupa = String(supabaseUrl || '').trim().replace(/\/+$/, '');
    if (cleanSupa && cleanSupa.startsWith('https://')) {
      const redirectTo = window.location.origin + window.location.pathname;
      window.location.href = `${cleanSupa}/auth/v1/authorize?provider=google&redirect_to=${encodeURIComponent(redirectTo)}`;
      return { started: true, method: 'supabase' };
    }

    return { started: false, reason: 'needs_client_id' };
  }

  _checkOAuthRedirectHash() {
    try {
      const hash = window.location.hash || '';
      if (!hash.includes('access_token=')) return;
      const params = new URLSearchParams(hash.replace(/^#/, ''));
      const accessToken = params.get('access_token');
      const payload = decodeJwtPayload(accessToken);
      if (!payload) return;

      const meta = payload.user_metadata || {};
      const name = meta.full_name || meta.name || payload.email || 'Google Explorer';
      const user = {
        sub: String(payload.sub || ''),
        name: String(name).slice(0, 32),
        givenName: String(meta.given_name || name.split(' ')[0] || '').slice(0, 20),
        email: String(payload.email || ''),
        picture: String(meta.avatar_url || meta.picture || ''),
        provider: 'google-supabase',
        signedInAt: Date.now(),
      };
      this._saveUser(user);
      // Clean sensitive token from URL bar
      window.history.replaceState({}, document.title, window.location.pathname + window.location.search);
    } catch {}
  }

  signOut() {
    try {
      if (window.google?.accounts?.id && this.user?.email) {
        window.google.accounts.id.revoke(this.user.email, () => {});
      }
      window.google?.accounts?.id?.disableAutoSelect?.();
    } catch {}
    this._saveUser(null);
  }

  _getAccountSettingsKey() {
    if (!this.user) return null;
    const raw = (this.user.sub || this.user.email || '').trim().toLowerCase();
    if (!raw) return null;
    return `walktheworld_acct_settings_${raw.replace(/[^a-z0-9_@.-]/g, '_')}`;
  }

  /**
   * Persist ALL user settings tied specifically to the signed-in Google account!
   */
  saveAccountSettings(settingsObj) {
    const key = this._getAccountSettingsKey();
    if (!key || !settingsObj) return false;
    try {
      localStorage.setItem(key, JSON.stringify({ ...settingsObj, updatedAt: Date.now() }));
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Restore saved settings for the currently signed-in Google account (returns null if none).
   */
  loadAccountSettings() {
    const key = this._getAccountSettingsKey();
    if (!key) return null;
    try {
      const raw = localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  }
}

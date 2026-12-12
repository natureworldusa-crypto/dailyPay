/**
 * =========================================================================
 * DailyPay - Google OAuth2 Authentication & Automatic Sheet Discovery
 * =========================================================================
 * Uses Google Identity Services (GIS) with Testing-mode owner-only access.
 * After Google Sign-In, automatically locates the owner's existing
 * "DailyPay Tracker" Google Sheet via Google Drive metadata search.
 * Zero API Keys, zero spreadsheet IDs, and zero personal data in GitHub.
 * =========================================================================
 */

const AUTH_STORAGE_KEY = "dailyPay_googleAuth";
const DEFAULT_SHEET_NAME = "DailyPay Tracker";
const GOOGLE_SCOPES = [
  "openid",
  "email",
  "profile",
  "https://www.googleapis.com/auth/drive.metadata.readonly",
  "https://www.googleapis.com/auth/spreadsheets"
].join(" ");

class AuthManager {
  constructor() {
    this.tokenClient = null;
    this.initializedClientId = null;
    this.session = this.loadSession();
  }

  /**
   * Load persisted OAuth session from localStorage
   */
  loadSession() {
    try {
      const raw = localStorage.getItem(AUTH_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !parsed.accessToken || !parsed.expiresAt) return null;
      return parsed;
    } catch (e) {
      console.warn("Failed to load Google auth session", e);
      return null;
    }
  }

  saveSession(session) {
    this.session = session;
    try {
      localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(session));
    } catch (e) {
      console.error("Failed to save auth session", e);
    }
  }

  clearSession() {
    this.session = null;
    try {
      localStorage.removeItem(AUTH_STORAGE_KEY);
    } catch (e) {
      console.error("Failed to clear auth session", e);
    }
  }

  /**
   * True if we currently hold a non-expired OAuth access token (with 60s buffer)
   */
  hasValidToken() {
    return Boolean(
      this.session &&
      this.session.accessToken &&
      this.session.expiresAt &&
      Date.now() < (this.session.expiresAt - 60000)
    );
  }

  /**
   * True when signed in with Google AND the target Google Sheet is linked
   */
  isAuthenticated() {
    const settings = window.dataStore?.settings || {};
    return this.hasValidToken() && Boolean(settings.spreadsheetId);
  }

  getAccessToken() {
    return this.hasValidToken() ? this.session.accessToken : null;
  }

  getUser() {
    return this.session?.user || null;
  }

  getClientId() {
    return (window.dataStore?.settings?.googleClientId || "").trim();
  }

  getTargetSheetName() {
    return (window.dataStore?.settings?.spreadsheetName || DEFAULT_SHEET_NAME).trim() || DEFAULT_SHEET_NAME;
  }

  /**
   * Initialize auth gate and restore active session if still within 1-hour token window
   */
  async init() {
    this.bindAuthGateEvents();

    if (this.hasValidToken()) {
      const settings = window.dataStore.settings;
      if (settings.spreadsheetId) {
        this.showAppShell();
        window.app.onAuthenticated();
        return;
      }

      this.showAuthGate();
      this.setSignInLoading(true, "Finding DailyPay Tracker in Google Drive...");
      await this.discoverAndConnectSheet(this.session.accessToken);
      return;
    }

    if (this.session) {
      this.clearSession();
    }
    window.dataStore.clearAll();
    this.showAuthGate();
  }

  bindAuthGateEvents() {
    const signInBtn = document.getElementById("googleSignInBtn");
    const retryFindBtn = document.getElementById("authRetryFindSheetBtn");
    const headerSignOutBtn = document.getElementById("headerSignOutBtn");

    if (signInBtn) {
      signInBtn.addEventListener("click", () => this.signIn());
    }

    if (retryFindBtn) {
      retryFindBtn.addEventListener("click", async () => {
        const nameInput = document.getElementById("authSheetNameInput");
        const customName = (nameInput?.value || "").trim() || DEFAULT_SHEET_NAME;
        window.dataStore.saveSettings({ spreadsheetName: customName, spreadsheetId: "" });

        const token = this.getAccessToken();
        if (!token) {
          this.signIn();
          return;
        }
        this.hideAuthError();
        this.setSignInLoading(true, `Searching Drive for "${customName}"...`);
        await this.discoverAndConnectSheet(token, customName);
      });
    }

    if (headerSignOutBtn) {
      headerSignOutBtn.addEventListener("click", () => this.logout());
    }
  }

  /**
   * Ensure GIS OAuth2 token client is ready for the configured Client ID
   */
  ensureTokenClient() {
    const clientId = this.getClientId();
    if (!clientId) {
      this.showAuthError("Google OAuth Client ID is missing.");
      return false;
    }

    if (!window.google?.accounts?.oauth2) {
      this.showAuthError("Google Sign-In library is still loading. Please wait a moment and try again.");
      return false;
    }

    if (!this.tokenClient || this.initializedClientId !== clientId) {
      this.tokenClient = window.google.accounts.oauth2.initTokenClient({
        client_id: clientId,
        scope: GOOGLE_SCOPES,
        callback: (resp) => this.handleTokenResponse(resp),
        error_callback: (err) => {
          console.error("Google OAuth error:", err);
          this.setSignInLoading(false);
          this.showAuthError("Google Sign-In was cancelled or blocked. Make sure popups are allowed.");
        }
      });
      this.initializedClientId = clientId;
    }

    return true;
  }

  /**
   * Trigger Google OAuth sign-in popup (uses prompt: '' if previously linked for 1-click renewal)
   */
  signIn() {
    this.hideAuthError();
    if (!this.ensureTokenClient()) return;

    this.setSignInLoading(true, "Waiting for Google Sign-In...");
    const hasPreviouslyLinked = Boolean(window.dataStore?.settings?.spreadsheetId);

    try {
      this.tokenClient.requestAccessToken({
        prompt: hasPreviouslyLinked ? "" : "select_account"
      });
    } catch (err) {
      console.error("Failed to open Google Sign-In:", err);
      this.setSignInLoading(false);
      this.showAuthError("Unable to start Google Sign-In: " + err.message);
    }
  }

  async handleTokenResponse(resp) {
    if (!resp || resp.error || !resp.access_token) {
      this.setSignInLoading(false);
      this.showAuthError(resp?.error_description || resp?.error || "Google sign-in failed.");
      return;
    }

    const accessToken = resp.access_token;
    const expiresInSec = Number(resp.expires_in) || 3600;
    const expiresAt = Date.now() + (expiresInSec * 1000);

    try {
      const userRes = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", {
        headers: { "Authorization": `Bearer ${accessToken}` }
      });

      if (!userRes.ok) {
        throw new Error(`Failed to fetch Google user profile (HTTP ${userRes.status})`);
      }

      const userInfo = await userRes.json();
      const user = {
        email: userInfo.email || "",
        name: userInfo.name || userInfo.email || "Google User",
        picture: userInfo.picture || ""
      };

      this.saveSession({ accessToken, expiresAt, user });

      if (window.dataStore.settings.spreadsheetId) {
        this.setSignInLoading(false);
        this.showAppShell();
        window.app.onAuthenticated();
        return;
      }

      this.setSignInLoading(true, `Finding "${this.getTargetSheetName()}" in Google Drive...`);
      await this.discoverAndConnectSheet(accessToken);
    } catch (err) {
      console.error("Error completing Google sign-in:", err);
      this.clearSession();
      this.setSignInLoading(false);
      this.showAuthError("Sign-in failed: " + err.message);
    }
  }

  /**
   * Automatically find the existing spreadsheet by name in the owner's Google Drive
   */
  async discoverAndConnectSheet(accessToken, sheetNameOverride = null) {
    const targetName = (sheetNameOverride || this.getTargetSheetName()).trim();
    const escapedName = targetName.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
    const query = `name='${escapedName}' and mimeType='application/vnd.google-apps.spreadsheet' and trashed=false`;
    const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(query)}&fields=files(id,name)&orderBy=modifiedTime%20desc&pageSize=5`;

    try {
      const res = await fetch(url, {
        headers: {
          "Authorization": `Bearer ${accessToken}`,
          "Accept": "application/json"
        }
      });

      if (res.status === 401) {
        this.handleUnauthorized();
        return { success: false, message: "Session expired." };
      }

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data?.error?.message || `Google Drive search failed (HTTP ${res.status})`);
      }

      const files = data.files || [];
      if (files.length === 0) {
        this.setSignInLoading(false);
        this.showSheetNameFallback(targetName);
        this.showAuthError(`Could not find an existing Google Sheet named "${targetName}" in your Google Drive. Check the exact name below and try again.`);
        return { success: false, message: `Sheet "${targetName}" not found.` };
      }

      const sheetFile = files[0];
      window.dataStore.saveSettings({
        spreadsheetId: sheetFile.id,
        spreadsheetName: sheetFile.name || targetName
      });

      if (window.sheetsClient) {
        window.sheetsClient.verifiedSheetId = null;
        const prep = await window.sheetsClient.ensureWorkHoursSheet();
        if (!prep.success) {
          throw new Error(prep.message || "Failed to initialize WorkHours tab.");
        }
      }

      this.hideSheetNameFallback();
      this.setSignInLoading(false);
      this.showAppShell();
      window.app.onAuthenticated();
      return { success: true, file: sheetFile };
    } catch (err) {
      console.error("Spreadsheet discovery error:", err);
      this.setSignInLoading(false);
      this.showSheetNameFallback(targetName);
      this.showAuthError(err.message);
      return { success: false, message: err.message };
    }
  }

  /**
   * Re-discover spreadsheet from Settings modal
   */
  async relinkSheetByName(newSheetName) {
    const token = this.getAccessToken();
    if (!token) {
      this.handleUnauthorized();
      return { success: false, message: "Please sign in with Google first." };
    }

    const cleanName = (newSheetName || DEFAULT_SHEET_NAME).trim();
    window.dataStore.saveSettings({ spreadsheetName: cleanName, spreadsheetId: "" });
    return await this.discoverAndConnectSheet(token, cleanName);
  }

  /**
   * Handle 401/expired token from Google APIs
   */
  handleUnauthorized(message = "Your 1-hour Google session expired. Click Sign in with Google to continue.") {
    this.clearSession();
    this.setSignInLoading(false);
    window.app.stopRealtimeSync();
    this.showAuthGate();
    this.showAuthError(message);
  }

  /**
   * Sign out, revoke Google access token, wipe cached shift records from localStorage
   */
  logout() {
    const token = this.session?.accessToken;
    if (token && window.google?.accounts?.oauth2?.revoke) {
      try {
        window.google.accounts.oauth2.revoke(token, () => {});
      } catch (e) {
        // Best-effort revoke
      }
    }

    this.clearSession();
    window.dataStore.clearAll();
    window.app.onLoggedOut();
    this.showAuthGate();
  }

  showAuthGate() {
    const gate = document.getElementById("authGate");
    const appHeader = document.getElementById("appHeader");
    const appMain = document.getElementById("appMain");
    const appFooter = document.getElementById("appFooter");
    const appBottomNav = document.getElementById("appBottomNav");

    if (gate) gate.classList.remove("hidden");
    if (appHeader) appHeader.classList.add("hidden");
    if (appMain) appMain.classList.add("hidden");
    if (appFooter) appFooter.classList.add("hidden");
    if (appBottomNav) appBottomNav.classList.add("hidden");
  }

  showAppShell() {
    const gate = document.getElementById("authGate");
    const appHeader = document.getElementById("appHeader");
    const appMain = document.getElementById("appMain");
    const appFooter = document.getElementById("appFooter");
    const appBottomNav = document.getElementById("appBottomNav");

    if (gate) gate.classList.add("hidden");
    if (appHeader) appHeader.classList.remove("hidden");
    if (appMain) appMain.classList.remove("hidden");
    if (appFooter) appFooter.classList.remove("hidden");
    if (appBottomNav) appBottomNav.classList.remove("hidden");

    this.renderUserProfile();
  }

  showSheetNameFallback(currentName) {
    const panel = document.getElementById("authSheetNamePanel");
    const input = document.getElementById("authSheetNameInput");
    if (input) input.value = currentName || DEFAULT_SHEET_NAME;
    if (panel) panel.classList.remove("hidden");
  }

  hideSheetNameFallback() {
    const panel = document.getElementById("authSheetNamePanel");
    if (panel) panel.classList.add("hidden");
  }

  renderUserProfile() {
    const user = this.getUser();
    const pill = document.getElementById("userProfileBadge");
    const avatar = document.getElementById("userAvatarImg");
    const nameEl = document.getElementById("userDisplayName");
    const emailEl = document.getElementById("userDisplayEmail");

    if (!pill || !user) return;
    pill.classList.remove("hidden");
    if (avatar) {
      if (user.picture) {
        avatar.src = user.picture;
        avatar.classList.remove("hidden");
      } else {
        avatar.classList.add("hidden");
      }
    }
    if (nameEl) nameEl.textContent = user.name || "Owner";
    if (emailEl) emailEl.textContent = user.email || "";
  }

  setSignInLoading(loading, label = null) {
    const btn = document.getElementById("googleSignInBtn");
    const text = document.getElementById("googleSignInBtnText");
    if (!btn) return;
    btn.disabled = loading;
    if (text) {
      text.textContent = loading ? (label || "Signing in with Google...") : "Sign in with Google";
    }
  }

  showAuthError(msg) {
    const banner = document.getElementById("authErrorBanner");
    const text = document.getElementById("authErrorText");
    if (banner && text) {
      text.textContent = msg;
      banner.classList.remove("hidden");
    }
  }

  hideAuthError() {
    const banner = document.getElementById("authErrorBanner");
    if (banner) banner.classList.add("hidden");
  }
}

window.authManager = new AuthManager();

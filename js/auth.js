/**
 * =========================================================================
 * DailyPay - Google OAuth2 Authentication & Existing Sheet Picker
 * =========================================================================
 * Uses Google Identity Services (GIS) with minimal drive.file scope so the
 * app can only access the single existing Google Sheet selected by the owner.
 * No secrets, sheet IDs, or personal data are stored in GitHub code.
 * =========================================================================
 */

const AUTH_STORAGE_KEY = "dailyPay_googleAuth";
const GOOGLE_SCOPES = "openid email profile https://www.googleapis.com/auth/drive.file";

class AuthManager {
  constructor() {
    this.tokenClient = null;
    this.initializedClientId = null;
    this.pickerApiLoaded = false;
    this.session = this.loadSession();
  }

  /**
   * Load persisted OAuth session from localStorage if still valid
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
   * True when signed in with Google AND an existing Google Sheet is linked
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

  getApiKey() {
    return (window.dataStore?.settings?.googleApiKey || "").trim();
  }

  /**
   * Initialize auth gate and restore active session if still within 1-hour token window
   */
  init() {
    this.bindAuthGateEvents();
    this.syncSetupInputsFromSettings();

    if (this.hasValidToken()) {
      const settings = window.dataStore.settings;
      if (settings.spreadsheetId) {
        this.showAppShell();
        window.app.onAuthenticated();
        return;
      }
      // Signed in, waiting to pick existing sheet
      this.showAuthGate("pick-sheet");
      return;
    }

    // Expired or unauthenticated: wipe stale token & cached shift records
    if (this.session) {
      this.clearSession();
    }
    window.dataStore.clearAll();
    this.showAuthGate("sign-in");
  }

  bindAuthGateEvents() {
    const saveSetupBtn = document.getElementById("authSaveSetupBtn");
    const signInBtn = document.getElementById("googleSignInBtn");
    const pickSheetBtn = document.getElementById("authPickSheetBtn");
    const authSignOutBtn = document.getElementById("authGateSignOutBtn");
    const headerSignOutBtn = document.getElementById("headerSignOutBtn");
    const editSetupLink = document.getElementById("authToggleSetupBtn");

    if (saveSetupBtn) {
      saveSetupBtn.addEventListener("click", () => this.saveSetupConfig());
    }

    if (signInBtn) {
      signInBtn.addEventListener("click", () => this.signIn());
    }

    if (pickSheetBtn) {
      pickSheetBtn.addEventListener("click", () => this.openSheetPicker());
    }

    if (authSignOutBtn) {
      authSignOutBtn.addEventListener("click", () => this.logout());
    }

    if (headerSignOutBtn) {
      headerSignOutBtn.addEventListener("click", () => this.logout());
    }

    if (editSetupLink) {
      editSetupLink.addEventListener("click", () => {
        const panel = document.getElementById("authSetupPanel");
        if (panel) panel.classList.toggle("hidden");
      });
    }
  }

  syncSetupInputsFromSettings() {
    const clientId = this.getClientId();
    const apiKey = this.getApiKey();

    const gateClientInput = document.getElementById("authClientIdInput");
    const gateApiKeyInput = document.getElementById("authApiKeyInput");
    if (gateClientInput) gateClientInput.value = clientId;
    if (gateApiKeyInput) gateApiKeyInput.value = apiKey;

    const setupPanel = document.getElementById("authSetupPanel");
    const toggleBtn = document.getElementById("authToggleSetupBtn");
    if (setupPanel) {
      if (!clientId || !apiKey) {
        setupPanel.classList.remove("hidden");
      } else {
        setupPanel.classList.add("hidden");
      }
    }
    if (toggleBtn) {
      toggleBtn.classList.toggle("hidden", !clientId || !apiKey);
    }
  }

  saveSetupConfig() {
    const clientId = (document.getElementById("authClientIdInput")?.value || "").trim();
    const apiKey = (document.getElementById("authApiKeyInput")?.value || "").trim();

    if (!clientId || !clientId.includes(".apps.googleusercontent.com")) {
      this.showAuthError("Please enter a valid Google OAuth Client ID (ending in .apps.googleusercontent.com).");
      return;
    }
    if (!apiKey) {
      this.showAuthError("Please enter your Google Cloud API Key (needed to select your existing Google Sheet).");
      return;
    }

    window.dataStore.saveSettings({
      googleClientId: clientId,
      googleApiKey: apiKey
    });

    this.initializedClientId = null;
    this.tokenClient = null;
    this.hideAuthError();
    this.syncSetupInputsFromSettings();
    window.app.showToast("Google setup saved in this browser!", "success");
  }

  /**
   * Ensure GIS OAuth2 token client is ready for current Client ID
   */
  ensureTokenClient() {
    const clientId = this.getClientId();
    if (!clientId) {
      this.showAuthError("Please complete the one-time Google Setup above first.");
      document.getElementById("authSetupPanel")?.classList.remove("hidden");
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
   * Trigger Google OAuth sign-in popup (skips consent prompt if already approved previously)
   */
  signIn() {
    this.hideAuthError();
    if (!this.ensureTokenClient()) return;

    this.setSignInLoading(true);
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
      this.setSignInLoading(false);

      if (window.dataStore.settings.spreadsheetId) {
        this.showAppShell();
        window.app.onAuthenticated();
      } else {
        this.showAuthGate("pick-sheet");
      }
    } catch (err) {
      console.error("Error completing Google sign-in:", err);
      this.clearSession();
      this.setSignInLoading(false);
      this.showAuthError("Signed in, but failed to verify account profile: " + err.message);
    }
  }

  /**
   * Open Google Picker so the owner can select their existing Google Sheet once (drive.file scope)
   */
  openSheetPicker(onLinkedCallback = null) {
    this.hideAuthError();
    const token = this.getAccessToken();
    const clientId = this.getClientId();
    const apiKey = this.getApiKey();

    if (!token) {
      this.showAuthGate("sign-in");
      this.showAuthError("Please sign in with Google first.");
      return;
    }

    if (!apiKey || !clientId) {
      this.showAuthError("Google Client ID and API Key are required to open the Google Sheet picker.");
      return;
    }

    if (!window.gapi) {
      this.showAuthError("Google Picker library is still loading. Please try again in a moment.");
      return;
    }

    const buildAndShowPicker = () => {
      const appId = clientId.split("-")[0];
      const view = new google.picker.DocsView(google.picker.ViewId.SPREADSHEETS)
        .setIncludeFolders(false)
        .setSelectFolderEnabled(false);

      const picker = new google.picker.PickerBuilder()
        .addView(view)
        .setAppId(appId)
        .setOAuthToken(token)
        .setDeveloperKey(apiKey)
        .setTitle("Select Your Existing DailyPay Google Sheet")
        .setCallback(async (data) => {
          if (data.action === google.picker.Action.PICKER_CONFIRM && data.docs && data.docs[0]) {
            const doc = data.docs[0];
            window.dataStore.saveSettings({
              spreadsheetId: doc.id,
              spreadsheetName: doc.name || "DailyPay Sheet"
            });

            // Ensure WorkHours tab/headers exist without touching existing rows
            const prep = await window.sheetsClient.ensureWorkHoursSheet();
            if (!prep.success) {
              this.showAuthError(prep.message || "Selected sheet could not be accessed.");
              return;
            }

            this.showAppShell();
            window.app.onAuthenticated();
            window.app.showToast(`Linked existing sheet: ${doc.name}`, "success");

            if (typeof onLinkedCallback === "function") {
              onLinkedCallback(doc);
            }
          }
        })
        .build();

      picker.setVisible(true);
    };

    if (this.pickerApiLoaded && window.google?.picker) {
      buildAndShowPicker();
    } else {
      window.gapi.load("picker", {
        callback: () => {
          this.pickerApiLoaded = true;
          buildAndShowPicker();
        },
        onerror: () => {
          this.showAuthError("Failed to load Google Picker. Check your internet connection.");
        }
      });
    }
  }

  /**
   * Handle 401/expired token from Google Sheets API
   */
  handleUnauthorized(message = "Your 1-hour Google session expired. Click Sign in with Google to continue.") {
    this.clearSession();
    window.app.stopRealtimeSync();
    this.showAuthGate("sign-in");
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
    this.showAuthGate("sign-in");
  }

  showAuthGate(mode = "sign-in") {
    const gate = document.getElementById("authGate");
    const appHeader = document.getElementById("appHeader");
    const appMain = document.getElementById("appMain");
    const appFooter = document.getElementById("appFooter");

    const stepSignIn = document.getElementById("authStepSignIn");
    const stepPickSheet = document.getElementById("authStepPickSheet");
    const signedInEmailSpan = document.getElementById("authSignedInEmail");

    if (gate) gate.classList.remove("hidden");
    if (appHeader) appHeader.classList.add("hidden");
    if (appMain) appMain.classList.add("hidden");
    if (appFooter) appFooter.classList.add("hidden");

    if (mode === "pick-sheet") {
      if (stepSignIn) stepSignIn.classList.add("hidden");
      if (stepPickSheet) stepPickSheet.classList.remove("hidden");
      if (signedInEmailSpan) signedInEmailSpan.textContent = this.session?.user?.email || "";
    } else {
      if (stepSignIn) stepSignIn.classList.remove("hidden");
      if (stepPickSheet) stepPickSheet.classList.add("hidden");
      this.syncSetupInputsFromSettings();
    }
  }

  showAppShell() {
    const gate = document.getElementById("authGate");
    const appHeader = document.getElementById("appHeader");
    const appMain = document.getElementById("appMain");
    const appFooter = document.getElementById("appFooter");

    if (gate) gate.classList.add("hidden");
    if (appHeader) appHeader.classList.remove("hidden");
    if (appMain) appMain.classList.remove("hidden");
    if (appFooter) appFooter.classList.remove("hidden");

    this.renderUserProfile();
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

  setSignInLoading(loading) {
    const btn = document.getElementById("googleSignInBtn");
    const text = document.getElementById("googleSignInBtnText");
    if (!btn) return;
    btn.disabled = loading;
    if (text) {
      text.textContent = loading ? "Signing in with Google..." : "Sign in with Google";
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

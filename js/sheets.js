/**
 * =========================================================================
 * DailyPay - Direct Google Sheets API v4 Client
 * =========================================================================
 * Communicates directly with Google Sheets API v4 using the owner's
 * Google OAuth2 access token. No Apps Script or API Keys required.
 * Supports Upserting by date, Bulk Sync, Fetching, and Sheet Initialization.
 * =========================================================================
 */

const SHEETS_API_BASE = "https://sheets.googleapis.com/v4/spreadsheets";
const WORK_HOURS_SHEET = "WorkHours";
const WORK_HOURS_HEADERS = [
  "Date",
  "Start Time",
  "End Time",
  "Break (Mins)",
  "Total Hours",
  "Hourly Rate ($)",
  "Gross Pay ($)",
  "Columbus Tax ($)",
  "Net Pay ($)",
  "Notes",
  "Last Updated"
];

class GoogleSheetsClient {
  constructor() {
    this.isSyncing = false;
    this.lastSyncTime = null;
    this.verifiedSheetId = null;
  }

  getSpreadsheetId() {
    const settings = window.dataStore?.settings;
    return (settings && settings.spreadsheetId) ? settings.spreadsheetId.trim() : "";
  }

  getSpreadsheetName() {
    const settings = window.dataStore?.settings;
    return (settings && settings.spreadsheetName) ? settings.spreadsheetName.trim() : "Google Sheet";
  }

  getAccessToken() {
    return window.authManager ? window.authManager.getAccessToken() : null;
  }

  isConnected() {
    return Boolean(this.getSpreadsheetId() && this.getAccessToken());
  }

  /**
   * Shared authenticated fetch helper for Google Sheets API v4
   */
  async _apiFetch(path = "", options = {}) {
    const spreadsheetId = this.getSpreadsheetId();
    const token = this.getAccessToken();

    if (!spreadsheetId) {
      throw new Error("No Google Sheet linked. Please select your existing sheet.");
    }
    if (!token) {
      if (window.authManager) window.authManager.handleUnauthorized();
      throw new Error("Google session expired. Please sign in again.");
    }

    const url = `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}${path}`;
    const headers = {
      "Authorization": `Bearer ${token}`,
      "Accept": "application/json",
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {})
    };

    const response = await fetch(url, { ...options, headers });

    if (response.status === 401) {
      if (window.authManager) window.authManager.handleUnauthorized();
      throw new Error("Google session expired (401). Please sign in again.");
    }

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const apiMsg = data?.error?.message || `HTTP ${response.status}: ${response.statusText}`;
      throw new Error(apiMsg);
    }

    return data;
  }

  /**
   * Normalize date cell values (YYYY-MM-DD, ISO, or M/D/YYYY) into YYYY-MM-DD
   */
  normalizeDate(val) {
    if (val === null || val === undefined) return "";
    const str = String(val).trim();
    if (!str) return "";

    if (/^\d{4}-\d{2}-\d{2}/.test(str)) {
      return str.slice(0, 10);
    }

    const slashMatch = str.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (slashMatch) {
      const m = slashMatch[1].padStart(2, "0");
      const d = slashMatch[2].padStart(2, "0");
      const y = slashMatch[3];
      return `${y}-${m}-${d}`;
    }

    // Google Sheets serial date number fallback (days since 1899-12-30)
    if (/^\d+(\.\d+)?$/.test(str)) {
      const serial = Number(str);
      if (serial > 20000 && serial < 90000) {
        const utcMs = Math.round((serial - 25569) * 86400 * 1000);
        const dt = new Date(utcMs);
        const y = dt.getUTCFullYear();
        const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
        const d = String(dt.getUTCDate()).padStart(2, "0");
        return `${y}-${m}-${d}`;
      }
    }

    return str;
  }

  /**
   * Normalize time string ("9:00", "09:00:00", "5:30 PM") to "HH:MM" for <input type="time">
   */
  normalizeTime(val) {
    if (val === null || val === undefined) return "";
    const str = String(val).trim();
    if (!str) return "";

    const ampmMatch = str.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)$/i);
    if (ampmMatch) {
      let hours = parseInt(ampmMatch[1], 10);
      const mins = ampmMatch[2];
      const period = ampmMatch[3].toUpperCase();
      if (period === "PM" && hours < 12) hours += 12;
      if (period === "AM" && hours === 12) hours = 0;
      return `${String(hours).padStart(2, "0")}:${mins}`;
    }

    const hmMatch = str.match(/^(\d{1,2}):(\d{2})(?::\d{2})?$/);
    if (hmMatch) {
      return `${hmMatch[1].padStart(2, "0")}:${hmMatch[2]}`;
    }

    return str;
  }

  /**
   * Build 11-column row array matching the WorkHours schema (A:K)
   */
  buildRowValues(record) {
    const calc = window.taxEngine.calculate(record.totalHours, record.hourlyRate);
    const nowTimestamp = new Date().toISOString().replace("T", " ").slice(0, 19);

    return [
      record.date,
      record.startTime || "",
      record.endTime || "",
      Number(record.breakMinutes) || 0,
      Number(record.totalHours) || 0,
      Number(record.hourlyRate) || 12,
      Number(record.grossPay ?? calc.grossPay) || 0,
      Number(record.taxAmount ?? calc.taxes.totalTax) || 0,
      Number(record.netPay ?? calc.netPay) || 0,
      record.notes || "",
      nowTimestamp
    ];
  }

  /**
   * Ensure the WorkHours tab and header row exist in the linked spreadsheet
   */
  async ensureWorkHoursSheet() {
    const spreadsheetId = this.getSpreadsheetId();
    if (this.verifiedSheetId === spreadsheetId) {
      return { success: true };
    }

    try {
      const meta = await this._apiFetch("?fields=properties.title,sheets.properties(sheetId,title)");
      const sheets = meta.sheets || [];
      let targetSheet = sheets.find(s => s.properties?.title === WORK_HOURS_SHEET);

      if (!targetSheet) {
        const addRes = await this._apiFetch(":batchUpdate", {
          method: "POST",
          body: JSON.stringify({
            requests: [{ addSheet: { properties: { title: WORK_HOURS_SHEET } } }]
          })
        });
        targetSheet = addRes.replies?.[0]?.addSheet;
      }

      const sheetId = targetSheet?.properties?.sheetId;
      const headerRange = `${WORK_HOURS_SHEET}!A1:K1`;
      const headerCheck = await this._apiFetch(`/values/${encodeURIComponent(headerRange)}`);

      if (!headerCheck.values || headerCheck.values.length === 0 || headerCheck.values[0].length === 0) {
        await this._apiFetch(`/values/${encodeURIComponent(headerRange)}?valueInputOption=RAW`, {
          method: "PUT",
          body: JSON.stringify({ values: [WORK_HOURS_HEADERS] })
        });

        if (sheetId !== undefined) {
          await this._apiFetch(":batchUpdate", {
            method: "POST",
            body: JSON.stringify({
              requests: [
                {
                  updateSheetProperties: {
                    properties: { sheetId, gridProperties: { frozenRowCount: 1 } },
                    fields: "gridProperties.frozenRowCount"
                  }
                },
                {
                  repeatCell: {
                    range: { sheetId, startRowIndex: 0, endRowIndex: 1, startColumnIndex: 0, endColumnIndex: 11 },
                    cell: {
                      userEnteredFormat: {
                        backgroundColor: { red: 0.145, green: 0.388, blue: 0.922 },
                        textFormat: { bold: true, foregroundColor: { red: 1, green: 1, blue: 1 } }
                      }
                    },
                    fields: "userEnteredFormat(backgroundColor,textFormat)"
                  }
                }
              ]
            })
          });
        }
      }

      if (meta.properties?.title) {
        window.dataStore.saveSettings({ spreadsheetName: meta.properties.title });
      }
      this.verifiedSheetId = spreadsheetId;
      return { success: true };
    } catch (err) {
      console.error("Failed to verify WorkHours sheet:", err);
      return { success: false, message: err.message };
    }
  }

  /**
   * Test direct connection to linked Google Sheet
   */
  async testConnection() {
    if (!this.getSpreadsheetId()) {
      return { success: false, message: "No Google Sheet linked yet. Click Find & Link Sheet." };
    }
    if (!this.getAccessToken()) {
      return { success: false, message: "Please sign in with Google first." };
    }

    try {
      const meta = await this._apiFetch("?fields=properties.title");
      const title = meta.properties?.title || this.getSpreadsheetName();
      window.dataStore.saveSettings({ spreadsheetName: title });
      return { success: true, message: `Connected directly to "${title}" via your Google account!` };
    } catch (err) {
      return { success: false, message: err.message };
    }
  }

  /**
   * Read existing date -> 1-based sheet row index map from Column A
   */
  async _getDateRowMap() {
    const range = `${WORK_HOURS_SHEET}!A2:A`;
    const res = await this._apiFetch(
      `/values/${encodeURIComponent(range)}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`
    );
    const map = new Map();
    const rows = res.values || [];
    for (let i = 0; i < rows.length; i++) {
      const dateStr = this.normalizeDate(rows[i]?.[0]);
      if (dateStr && !map.has(dateStr)) {
        map.set(dateStr, i + 2); // 1-based sheet row (row 1 is headers)
      }
    }
    return map;
  }

  /**
   * Upsert a single record to Google Sheet
   * @param {object} record
   */
  async upsertToSheet(record) {
    if (!this.isConnected()) {
      return { success: false, offline: true, message: "Google Sheet not connected or signed out." };
    }

    this.isSyncing = true;
    this.updateStatusBadge("syncing");

    try {
      const prep = await this.ensureWorkHoursSheet();
      if (!prep.success) throw new Error(prep.message);

      const dateTarget = String(record.date).trim();
      const dateMap = await this._getDateRowMap();
      const rowIndex = dateMap.get(dateTarget) || -1;
      const rowValues = this.buildRowValues(record);

      let action = "inserted";
      if (rowIndex > 0) {
        const updateRange = `${WORK_HOURS_SHEET}!A${rowIndex}:K${rowIndex}`;
        await this._apiFetch(`/values/${encodeURIComponent(updateRange)}?valueInputOption=USER_ENTERED`, {
          method: "PUT",
          body: JSON.stringify({ values: [rowValues] })
        });
        action = "updated";
      } else {
        const appendRange = `${WORK_HOURS_SHEET}!A:K`;
        await this._apiFetch(
          `/values/${encodeURIComponent(appendRange)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
          {
            method: "POST",
            body: JSON.stringify({ values: [rowValues] })
          }
        );
      }

      this.lastSyncTime = new Date();
      this.updateStatusBadge("synced");

      return {
        success: true,
        action,
        rowIndex: rowIndex > 0 ? rowIndex : null,
        message: `Successfully ${action} ${dateTarget} in Google Sheet!`
      };
    } catch (err) {
      console.error("Error upserting to Google Sheet:", err);
      this.updateStatusBadge("error");
      return {
        success: false,
        error: err.message,
        message: err.message || "Failed to save to Google Sheet."
      };
    } finally {
      this.isSyncing = false;
    }
  }

  /**
   * Fetch all records from Google Sheet and synchronize local store
   * @param {boolean} silent
   */
  async fetchFromSheet(silent = false) {
    if (!this.isConnected()) {
      return { success: false, message: "Google Sheet not connected or signed out." };
    }

    if (this.isSyncing) return { success: false, inProgress: true };

    this.isSyncing = true;
    if (!silent) {
      this.updateStatusBadge("syncing");
    }

    try {
      const prep = await this.ensureWorkHoursSheet();
      if (!prep.success) throw new Error(prep.message);

      const range = `${WORK_HOURS_SHEET}!A2:K`;
      const data = await this._apiFetch(
        `/values/${encodeURIComponent(range)}?valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=FORMATTED_STRING`
      );

      const rows = data.values || [];
      const records = [];

      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        if (!row || row[0] === undefined || row[0] === null) continue;

        const dateStr = this.normalizeDate(row[0]);
        if (!dateStr) continue;

        const startTime = this.normalizeTime(row[1]);
        const endTime = this.normalizeTime(row[2]);
        const totalHours = Number(row[4]) || 0;

        if (totalHours <= 0 && !startTime && !endTime) continue;

        records.push({
          date: dateStr,
          startTime,
          endTime,
          breakMinutes: Number(row[3]) || 0,
          totalHours,
          hourlyRate: Number(row[5]) || 12,
          grossPay: Number(row[6]) || 0,
          taxAmount: Number(row[7]) || 0,
          netPay: Number(row[8]) || 0,
          notes: String(row[9] || ""),
          lastUpdated: String(row[10] || "")
        });
      }

      const prevRecords = window.dataStore.records;
      const prevKeys = prevRecords.map(r => `${r.date}_${r.totalHours}_${r.hourlyRate}_${r.notes || ""}`).join("|");
      const newKeys = records.map(r => `${r.date}_${r.totalHours}_${r.hourlyRate}_${r.notes || ""}`).join("|");
      const hasChanged = prevKeys !== newKeys || prevRecords.length !== records.length;

      window.dataStore.setAllRecords(records);
      this.lastSyncTime = new Date();
      this.updateStatusBadge("synced");

      return {
        success: true,
        hasChanged,
        count: records.length,
        message: records.length > 0
          ? `Successfully loaded ${records.length} records from Google Sheet.`
          : "Google Sheet is empty (0 shifts). Local app data cleared to match your sheet."
      };
    } catch (err) {
      if (!silent) {
        console.error("Error fetching from Google Sheet:", err);
        this.updateStatusBadge("error");
      }
      return {
        success: false,
        message: "Failed to fetch from Google Sheet: " + err.message
      };
    } finally {
      this.isSyncing = false;
    }
  }

  /**
   * Sync all local records to Google Sheet in bulk (batchUpdate + append)
   */
  async bulkSyncToSheet() {
    if (!this.isConnected()) {
      return { success: false, message: "Google Sheet not connected or signed out." };
    }

    const records = window.dataStore.records;
    if (records.length === 0) {
      return { success: true, message: "No local records to sync." };
    }

    this.isSyncing = true;
    this.updateStatusBadge("syncing");

    try {
      const prep = await this.ensureWorkHoursSheet();
      if (!prep.success) throw new Error(prep.message);

      const dateMap = await this._getDateRowMap();
      const updates = [];
      const inserts = [];

      for (const record of records) {
        const rowValues = this.buildRowValues(record);
        const existingRow = dateMap.get(String(record.date).trim());
        if (existingRow) {
          updates.push({
            range: `${WORK_HOURS_SHEET}!A${existingRow}:K${existingRow}`,
            values: [rowValues]
          });
        } else {
          inserts.push(rowValues);
        }
      }

      if (updates.length > 0) {
        await this._apiFetch("/values:batchUpdate", {
          method: "POST",
          body: JSON.stringify({
            valueInputOption: "USER_ENTERED",
            data: updates
          })
        });
      }

      if (inserts.length > 0) {
        const appendRange = `${WORK_HOURS_SHEET}!A:K`;
        await this._apiFetch(
          `/values/${encodeURIComponent(appendRange)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
          {
            method: "POST",
            body: JSON.stringify({ values: inserts })
          }
        );
      }

      this.lastSyncTime = new Date();
      this.updateStatusBadge("synced");
      return {
        success: true,
        message: `Synced ${records.length} records (${updates.length} updated, ${inserts.length} inserted)!`
      };
    } catch (err) {
      console.error("Bulk sync error:", err);
      this.updateStatusBadge("error");
      return { success: false, message: "Bulk sync failed: " + err.message };
    } finally {
      this.isSyncing = false;
    }
  }

  /**
   * Update UI status badge for sync state
   */
  updateStatusBadge(status) {
    const badge = document.getElementById("syncStatusBadge");
    const text = document.getElementById("syncStatusText");
    const icon = document.getElementById("syncStatusIcon");
    const mainTag = document.getElementById("mainSyncStatusTag");
    const mainSub = document.getElementById("mainSyncSubtext");

    const sheetName = this.getSpreadsheetName();

    if (!this.isConnected()) {
      if (badge) badge.className = "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-amber-500/10 text-amber-500 border border-amber-500/20";
      if (text) text.textContent = "Google Sheet: Not Linked";
      if (icon) icon.className = "w-2 h-2 rounded-full bg-amber-500";
      if (mainTag) {
        mainTag.className = "text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-400 border border-amber-500/20";
        mainTag.textContent = "Not Linked";
      }
      if (mainSub) mainSub.textContent = "Sign in with Google or open Settings (⚙️) to link your DailyPay Tracker sheet.";
      return;
    }

    switch (status) {
      case "syncing":
        if (badge) badge.className = "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-blue-500/10 text-blue-500 border border-blue-500/20 animate-pulse";
        if (text) text.textContent = "Syncing with Google Sheet...";
        if (mainTag) {
          mainTag.className = "text-[10px] font-semibold px-2 py-0.5 rounded-full bg-blue-500/10 text-blue-400 border border-blue-500/20 animate-pulse";
          mainTag.textContent = "Syncing...";
        }
        if (mainSub) mainSub.textContent = `Communicating directly with "${sheetName}"...`;
        break;
      case "synced":
        if (badge) badge.className = "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-500/10 text-emerald-500 border border-emerald-500/20";
        if (text) text.textContent = `Synced: ${sheetName}`;
        if (icon) icon.className = "w-2 h-2 rounded-full bg-emerald-500 animate-pulse";
        if (mainTag) {
          mainTag.className = "text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20";
          mainTag.textContent = "Private Google Sync";
        }
        if (mainSub) mainSub.textContent = `Connected directly to "${sheetName}" via your Google account. Checked: ${this.lastSyncTime ? this.lastSyncTime.toLocaleTimeString() : "Just now"}`;
        break;
      case "error":
        if (badge) badge.className = "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-rose-500/10 text-rose-500 border border-rose-500/20";
        if (text) text.textContent = "Sync error (saved locally)";
        if (icon) icon.className = "w-2 h-2 rounded-full bg-rose-500";
        if (mainTag) {
          mainTag.className = "text-[10px] font-semibold px-2 py-0.5 rounded-full bg-rose-500/10 text-rose-400 border border-rose-500/20";
          mainTag.textContent = "Sync Error";
        }
        if (mainSub) mainSub.textContent = "Unable to reach Google Sheet. Check your connection or sign in again.";
        break;
      default:
        if (badge) badge.className = "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-500/10 text-emerald-500 border border-emerald-500/20";
        if (text) text.textContent = `Connected: ${sheetName}`;
        if (icon) icon.className = "w-2 h-2 rounded-full bg-emerald-500";
        if (mainTag) {
          mainTag.className = "text-[10px] font-semibold px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20";
          mainTag.textContent = "Connected ✓";
        }
        if (mainSub) mainSub.textContent = `All shifts automatically upsert by date into "${sheetName}".`;
    }
  }
}

// Global instance
window.sheetsClient = new GoogleSheetsClient();

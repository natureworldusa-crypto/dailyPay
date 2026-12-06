# 💵 DailyPay - Work Hours & Columbus, OH Earnings Tracker

A modern, responsive web application hosted directly on **GitHub Pages** to log daily work hours, calculate real-time **Columbus, Ohio** tax withholdings, compute gross and net take-home earnings on both a **monthly** and **bi-weekly (every 2 weeks)** basis, and automatically **upsert** data into a **Google Sheet**.

---

## 🌟 Key Features

1. **⏱️ Flexible Work Hours Logging**:
   - **Default Date**: Automatically selects the current date in your local timezone upon opening, with one-click **"Today"** and **"Yesterday"** shortcut buttons.
   - **When-to-When Tracking**: Enter start time (From) and end time (To).
   - **Break Duration**: Unpaid break dropdown (0, 15, 30, 45, 60 minutes).
   - **Auto-Calculated & Editable**: Hours worked are calculated dynamically in real-time, with full ability to manually edit/override if desired.
   - **Hourly Rate**: Preset to **$12.00 USD** (editable per shift or in global settings).
   - **All Fields Editable**: Date, start time, end time, break, total hours, rate, and notes can be edited at any time.

2. **🔄 Smart Upsert Logic (No Duplicate Dates)**:
   - Selecting a date that has already been recorded alerts you immediately and pre-fills the form with that day's shift.
   - Submitting will **upsert (update)** that specific date's row in both local storage and Google Sheets rather than inserting duplicates.

3. **🏛️ Columbus, OH Tax Deduction Engine ($12.00/hr)**:
   - **Columbus Municipal Income Tax**: **2.50%** flat on all earned gross compensation.
   - **Federal FICA (Payroll Taxes)**: **7.65%** (Social Security: 6.20% + Medicare: 1.45%). *(Toggleable in settings for F-1 visa student exemption)*.
   - **Ohio State Income Tax (SIT)**: Estimated **1.10%** effective rate for $12/hr wage bracket.
   - **Federal Income Tax (FIT)**: Estimated **4.25%** effective withholding (accounting for standard deduction).
   - **Total Estimated Tax Deduction**: **15.50%** ($1.86/hr).
   - **Net Take-Home Pay**: **$10.14/hr** (84.50% of gross pay).

4. **📊 Dual Payroll Analytics (Monthly & Every 2 Weeks)**:
   - **Every 2 Weeks (Bi-Weekly) Pay Periods**: Grouped into standard 14-day payroll cycles with gross, taxes, and net take-home estimates.
   - **Printable Bi-Weekly Paystub**: Generates a clean, printable earnings statement complete with itemized Columbus, OH tax deductions.
   - **Monthly Summaries**: Calendar month view aggregating total hours, gross income, tax withholdings, and net pay.
   - **Visual Charts (Chart.js)**: Daily Gross vs. Net trend, Columbus tax breakdown doughnut chart, and hours worked timeline.

5. **☁️ Private Google Sign-In & Direct Sheets Sync**:
   - Secured behind **Sign in with Google** (Google OAuth 2.0 in owner-only Testing mode).
   - Automatically finds your existing `DailyPay Tracker` sheet after login and syncs directly via Google Sheets API v4 (no Apps Script URL, no API Key, and no setup box needed).
   - Zero shift data, sheet IDs, or passwords are stored in the GitHub repository.

---

## 🚀 How to Load from GitHub (GitHub Pages Setup)

This web application is built as a zero-dependency, static Single Page Application (HTML5, Tailwind CSS, Chart.js) ready for instant GitHub Pages hosting.

### Step 1: Push Code to GitHub
```bash
git add .
git commit -m "feat: complete DailyPay tracker with Google Sheets upsert and Columbus OH tax engine"
git push -u origin main
```

### Step 2: Enable GitHub Pages
1. Open your repository on GitHub: [https://github.com/natureworldusa-crypto/dailyPay](https://github.com/natureworldusa-crypto/dailyPay)
2. Go to **Settings** > **Pages** (in the left sidebar).
3. Under **Build and deployment**:
   - **Source**: Select **Deploy from a branch**
   - **Branch**: Select `main` and folder `/ (root)`
   - Click **Save**
4. Within 1 minute, your webpage will be live at:
   👉 **`https://natureworldusa-crypto.github.io/dailyPay/`**

*(A GitHub Actions workflow `.github/workflows/deploy.yml` is also included if you prefer GitHub Actions deployment).*

---

## 🔒 How to Set Up Google Sign-In & Connect Your Existing Google Sheet

DailyPay talks directly to **Google Sheets** using your own Google account login—no API Key, no Apps Script URL, and no spreadsheet ID are stored in GitHub.

### 1. Create Your Google Cloud Project & Enable the 2 APIs
1. Open [Google Cloud Console](https://console.cloud.google.com/) and create a new project (e.g., `DailyPay`).
2. Go to **APIs & Services > Library** and enable these **2 APIs** *(if Google shows a "You may need credentials" banner on each API page, ignore/skip it—you only create 1 OAuth Client ID after both are enabled)*:
   - **Google Sheets API**
   - **Google Drive API** *(used only to locate your `DailyPay Tracker` spreadsheet ID by name after login)*

### 2. Lock Access to Your Google Account Only (Google Auth Platform / OAuth Consent Screen)
1. In the left menu, go to **APIs & Services > OAuth consent screen** (or open the top-left `☰` menu and select **Google Auth Platform**).
2. If you see *"Google Auth Platform not configured yet"*, click **Get Started**:
   - **App Information:** Set **App name** to `DailyPay`, select your Gmail under **User support email**, and click **Next**.
   - **Audience:** Select **External** and click **Next**.
   - **Contact Information:** Enter your Gmail address and click **Next**.
   - **Finish:** Check *"I agree to the Google API Services: User Data Policy"*, click **Continue**, then **Create**.
3. In the left sidebar under **Google Auth Platform**, click **Audience**:
   - Confirm **Publishing status** is **Testing** *(do **NOT** click "Publish app" — keeping it in **Testing** blocks every other Google account)*.
   - Scroll to **Test users**, click **+ Add users**, add **ONLY your own Gmail address**, and click **Save**.

### 3. Create Your OAuth Client ID (No API Key Needed)
1. In the left sidebar under **Google Auth Platform**, click **Clients** (or go to **APIs & Services > Credentials > + Create Credentials > OAuth client ID**).
2. Click **+ Create client** and set:
   - **Application type:** `Web application`
   - **Name:** `DailyPay Web`
   - **Authorized JavaScript origins:** Click **+ Add URI** and add `https://natureworldusa-crypto.github.io` *(add `http://localhost:8080` as well if testing locally — no trailing slash `/`)*
3. Click **Create**. Make sure `googleClientId` in `js/storage.js` matches your Client ID (`...apps.googleusercontent.com`). *(An OAuth Web Client ID is a public identifier, not a secret—Google locks it to your website origin and your Testing-mode Gmail only.)*

### 4. Sign In on Any Device
1. Make sure you already have a Google Sheet named **`DailyPay Tracker`** in your Google Drive.
2. Open your DailyPay webpage (`Ctrl + F5` to hard refresh if needed).
3. Click **Sign in with Google** and log in with your Gmail *(if Google displays a "Google hasn't verified this app" notice because it's in private Testing mode, click **Continue** and allow the permissions)*.
4. DailyPay automatically finds **`DailyPay Tracker`**, ensures the `WorkHours` tab/columns exist, and loads your shifts!

> **Cleanup Tip:**
> - If you previously deployed `google-apps-script/Code.gs`, open your Google Sheet > **Extensions > Apps Script > Deploy > Manage deployments** and **Archive** the old Web App deployment.
> - If you previously created a **Google Cloud API Key** or enabled **Google Picker API**, you can delete the API Key and disable **Google Picker API**—neither is needed anymore.

---

## 🗂️ Google Sheet Columns Created Automatically

When DailyPay connects to your spreadsheet, it uses (or creates) a formatted `WorkHours` tab with the following columns:

| Column | Header | Description |
|---|---|---|
| A | **Date** | Shift date (`YYYY-MM-DD`) - unique key used for upserting |
| B | **Start Time** | Shift start time (e.g., `09:00`) |
| C | **End Time** | Shift end time (e.g., `17:00`) |
| D | **Break (Mins)** | Unpaid break duration in minutes |
| E | **Total Hours** | Net hours worked (formatted to 2 decimal places) |
| F | **Hourly Rate ($)** | Hourly rating (default: `$12.00`) |
| G | **Gross Pay ($)** | Total Hours &times; Hourly Rate |
| H | **Columbus Tax ($)** | Total tax deductions (City 2.5%, FICA, State, Fed) |
| I | **Net Pay ($)** | Actual take-home earnings |
| J | **Notes** | Tasks, shift description, or notes |
| K | **Last Updated** | Timestamp of when the row was created or last upserted |

---

## 🏛️ Columbus, OH Tax Breakdown Details

For an hourly wage of **$12.00 USD/hr**:

| Tax Category | Jurisdiction | Rate % | Deduction per $12.00/hr | Notes |
|---|---|---|---|---|
| **Columbus Municipal Income Tax** | Columbus, OH | **2.50%** | **$0.30** | Mandatory flat city tax on all earnings within Columbus city limits |
| **Social Security (OASDI)** | Federal (FICA) | **6.20%** | **$0.74** | Standard federal retirement contribution |
| **Medicare Hospital Insurance** | Federal (FICA) | **1.45%** | **$0.17** | Standard federal health program contribution |
| **Ohio State Income Tax (SIT)** | Ohio | **~1.10%** | **$0.13** | Estimated effective Ohio state withholding |
| **Federal Income Tax (FIT)** | Federal | **~4.25%** | **$0.51** | Estimated effective single-filer rate after standard deduction |
| **TOTAL TAX DEDUCTIONS** | — | **15.50%** | **$1.86** | Total tax withheld per hour |
| **NET TAKE-HOME EARNINGS** | — | **84.50%** | **$10.14** | Actual earnings in pocket per hour |

> **Tip for International Students / F-1 Visa Workers**: If you are working on-campus on an F-1 visa, you may be exempt from FICA taxes. You can check the **"FICA Tax Exempt"** box in the Settings modal to automatically exclude the 7.65% FICA deduction.

---

## 💻 Tech Stack
- **Frontend**: HTML5, Modern Vanilla JavaScript (ES6+), CSS3.
- **Styling**: Tailwind CSS, Plus Jakarta Sans, JetBrains Mono.
- **Data Visualization**: Chart.js.
- **Hosting**: GitHub Pages.
- **Backend / Database**: Google Sheets API v4 & Drive metadata lookup (`drive.metadata.readonly` + `spreadsheets`).
- **Authentication**: Google Identity Services (OAuth 2.0, owner-only Testing mode).
- **Storage**: Browser LocalStorage (cleared on Sign Out) with direct Google Sheet synchronization.

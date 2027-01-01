[![Lunverre for Windows](media/cover.png)](https://github.com/kyomi-ml/lunverre/releases/tag/v3.3.0)

# Lunverre 3.3.0

A private Windows catalog for things you're comparing. Enter a price, note what's included, set a target and compare three options side by side. Prices come from your own entries or the built-in nfaaccounts.com NFA account scanner. No account is required.

**[Download the MSI](https://github.com/kyomi-ml/lunverre/releases/download/v3.3.0/Lunverre-3.3.0-x64.msi)** · **[Portable EXE](https://github.com/kyomi-ml/lunverre/releases/download/v3.3.0/Lunverre-3.3.0-Portable.exe)** · [Video from 3.1](https://github.com/kyomi-ml/lunverre/releases/download/v3.1.0/Lunverre-3.1.0-Preview.mp4) · [Русский](README.md)

> [!IMPORTANT]
> **Before opening 3.3.0**, quit Lunverre from the tray and save a separate copy of the entire profile, including its keys. Both packages use `%LOCALAPPDATA%\NFAHub\data` by default. Windows encrypts the 3.0 or 3.1 database on first use. Older releases require the original copy to roll back.
>
> The per-user MSI replaces NFA Hub 2.5.0. Only selected local data carries over. The NFAACCOUNTS.com catalog, accounts, bonuses, orders, refunds and purchases remain in the app. Both packages use a local signing certificate, so Windows may report an unknown publisher. Check the [SHA-256 list](https://github.com/kyomi-ml/lunverre/releases/download/v3.3.0/Lunverre-SHA256SUMS.txt) before running them.

## What's new in 3.3.0

- **A clean catalog after every scan.** Lots missing from nfaaccounts.com are deleted together with their price history, events and mappings, so sold accounts no longer pile up. Incomplete scans still keep previous records.
- **Currency and link at hand.** Catalog and Matches show the account wallet currency (for example, CNY 53.91) and a quick copy-link button next to each lot.
- Profile encryption, safe order fields and recovery from 3.2.0 remain in place.

[Release notes](https://github.com/kyomi-ml/lunverre/releases/tag/v3.3.0) · [Audit report](docs/AUDIT-3.2.0.md) · [Offline guide in Russian](https://github.com/kyomi-ml/lunverre/releases/download/v3.3.0/Lunverre-3.3.0-Guide.html)

[![Product tour with sample camera data](media/tour.gif)](https://github.com/kyomi-ml/lunverre/releases/download/v3.1.0/Lunverre-3.1.0-Preview.mp4)

## Start a collection

1. Launch the x64 EXE or install the MSI. If Microsoft WebView2 is missing, choose installation with internet access or use your browser. Select English at first launch.
2. Add an entry in Overview. Enable watching and enter a target. Update the price manually when it changes. Crossing the target creates a local event.
3. Open Catalog to compare items. Use **Ctrl+K** for search, the arrow keys to select and Enter to open. Customize Overview to reorder widgets and pin up to six actions.
4. Keep receipts and notes in Orders. Open Analytics to explore recent activity. Closing the window hides it in the tray. Use the tray menu to quit completely.

### NFA account scanner

**Known issue in 3.3.0.** Authorization when placing an order on NFAACCOUNTS.com remains unresolved. Error handling was tested with simulated responses. Live payments, refunds and replacements were not tested.

Use «Check now» on Matches or Catalog. The scanner also loads lot details (country, Steam Guard); cards show balance in $, price per $1, level, hours and flags. System → «NFA accounts» → «Scan now» remains available. The scanner reads the public nfaaccounts.com catalog and adds entries to Catalog: `#id · persona`, price and a note with balance, level, hours, country, Steam Guard and flags. Link a free `user_token` in Accounts (stored via DPAPI), claim bonuses in Bonuses, and use «Check statuses», refunds, replacement and notes in Orders; the lot card has a Buy action. Auto-scan is on by default (every 10 minutes); `LUNVERRE_NFA_SCAN=0` disables it, `LUNVERRE_NFA_SCAN_INTERVAL_MIN` changes the interval, `NFA_BASE_URL` changes the source.

## Storage and recovery

Both packages normally share `%LOCALAPPDATA%\NFAHub\data`. The portable program extracts its runtime under AppData. To try the app separately, quit all instances and run these commands from the download folder in a fresh PowerShell window.

```powershell
$env:LUNVERRE_DATA = Join-Path $env:LOCALAPPDATA 'Lunverre\Trial'
& .\Lunverre-3.3.0-Portable.exe
```

Create a backup in System. Version 3.3.0 encrypts the working database on first launch on Windows. Keep a separate copy of the original profile before upgrading. Keep the new database and its `lunverre.key` together under the same Windows account. JSON exports remain readable on disk. Encrypted backups have their own key. Restoring an old backup replaces current data with supported fields. There is no reverse sync to 2.5.0.

## Development

On Windows x64 with Node 24.22.0, PowerShell 7 and Chrome, run `npm ci`, `npm run check` and `npm run qa:web`. Use an isolated profile for `npm start`. Run `npm run build:windows` for the desktop binaries. The packaged runtime includes Node.

[Guide and screenshots](docs/GUIDE.md) · [Installation](docs/INSTALL.md) · [Validation](docs/QA.md) · [Build guide](docs/DEVELOPMENT.md) · [Privacy](PRIVACY.md) · [Report a bug](https://github.com/kyomi-ml/lunverre/issues) · [MIT](LICENSE) · [Licenses](THIRD_PARTY_NOTICES.md)
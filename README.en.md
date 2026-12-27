[![Lunverre for Windows](media/cover.png)](https://github.com/kyomi-ml/lunverre/releases/download/v3.1.0/Lunverre-3.1.0-Preview.mp4)

# Lunverre 3.1.0

A private Windows catalog for things you're comparing. Enter a price, note what's included, set a target and compare three options side by side. Prices come from your own entries or the built-in nfaaccounts.com NFA account scanner. No account is required.

**[Download portable EXE](https://github.com/kyomi-ml/lunverre/releases/download/v3.1.0/Lunverre-3.1.0-Portable.exe)** · **[Download MSI](https://github.com/kyomi-ml/lunverre/releases/download/v3.1.0/Lunverre-3.1.0-x64.msi)** · [32-second film with sound](https://github.com/kyomi-ml/lunverre/releases/download/v3.1.0/Lunverre-3.1.0-Preview.mp4) · [Русский](README.md)

> [!IMPORTANT]
> The per-user MSI replaces NFA Hub 2.5.0. Only selected local data carries over. The NFA account catalog scanner reads nfaaccounts.com, and the NFA Hub 2.5 account tools are back: user_token accounts, bonuses, orders, refunds, and purchases. Back up the entire old profile and its key first. Both packages use a local signing certificate, so Windows may report an unknown publisher. Check the [SHA-256 list](https://github.com/kyomi-ml/lunverre/releases/download/v3.1.0/Lunverre-SHA256SUMS.txt) before running them.

[![Product tour with sample camera data](media/tour.gif)](https://github.com/kyomi-ml/lunverre/releases/download/v3.1.0/Lunverre-3.1.0-Preview.mp4)

## Start a collection

1. Launch the x64 EXE or install the MSI. If Microsoft WebView2 is missing, choose installation with internet access or use your browser. Select English at first launch.
2. Add an entry in Overview. Enable watching and enter a target. Update the price manually when it changes. Crossing the target creates a local event.
3. Open Catalog to compare items. Use **Ctrl+K** for search, the arrow keys to select and Enter to open. Customize Overview to reorder widgets and pin up to six actions.
4. Keep receipts and notes in Orders. Open Analytics to explore recent activity. Closing the window hides it in the tray. Use the tray menu to quit completely.

### NFA account scanner

Use «Check now» on Matches or Catalog. The scanner also loads lot details (country, Steam Guard); cards show balance in $, price per $1, level, hours and flags. System → «NFA accounts» → «Scan now» remains available. The scanner reads the public nfaaccounts.com catalog and adds entries to Catalog: `#id · persona`, price and a note with balance, level, hours, country, Steam Guard and flags. Link a free `user_token` in Accounts (stored via DPAPI), claim bonuses in Bonuses, and use «Check statuses», refunds, replacement and notes in Orders; the lot card has a Buy action. Auto-scan is on by default (every 10 minutes); `LUNVERRE_NFA_SCAN=0` disables it, `LUNVERRE_NFA_SCAN_INTERVAL_MIN` changes the interval, `NFA_BASE_URL` changes the source.

## Storage and recovery

Both packages normally share `%LOCALAPPDATA%\NFAHub\data`. The portable program extracts its runtime under AppData. To try the app separately, quit all instances and run these commands from the download folder in a fresh PowerShell window.

```powershell
$env:LUNVERRE_DATA = Join-Path $env:LOCALAPPDATA 'Lunverre\Trial'
& .\Lunverre-3.1.0-Portable.exe
```

Create a backup in System. The live SQLite database and exported JSON are readable on disk. Encrypted backups rely on the current Windows user and a separate key. Keep the profile and keys private. Restoring an old backup replaces current data with supported fields. There is no reverse sync to 2.5.0.

## Development

On Windows x64 with Node 24.22.0, PowerShell 7 and Chrome, run `npm ci`, `npm run check` and `npm run qa:web`. Use an isolated profile for `npm start`. Run `npm run build:windows` for the desktop binaries. The packaged runtime includes Node.

[Guide and screenshots](docs/GUIDE.md) · [Installation](docs/INSTALL.md) · [Validation](docs/QA.md) · [Build guide](docs/DEVELOPMENT.md) · [Privacy](PRIVACY.md) · [Report a bug](https://github.com/kyomi-ml/lunverre/issues) · [MIT](LICENSE) · [Licenses](THIRD_PARTY_NOTICES.md)
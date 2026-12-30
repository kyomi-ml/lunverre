using System;
using System.Diagnostics;
using Microsoft.Win32;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using System.Drawing;
using System.Threading.Tasks;
using System.IO;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal sealed class Desktop : Form {
    readonly NotifyIcon tray = new NotifyIcon();
    readonly Timer timer = new Timer { Interval=300 };
    readonly Label state = new Label { Dock=DockStyle.Fill, Text="Lunverre   ·   Открываем локальный профиль…", TextAlign=ContentAlignment.MiddleCenter };
    Process node;
    WebView2 view;
    string address, origin;
    bool exit, quitOnClose, browser, ready, verifying;
    int ticks;
    int testNotices;
    bool testBalloonShown;

    [DllImport("dwmapi.dll")]
    static extern int DwmSetWindowAttribute(IntPtr hwnd,int attr,ref int value,int size);

    protected override void OnHandleCreated(EventArgs e) {
        base.OnHandleCreated(e);
        int rounded=2;
        DwmSetWindowAttribute(Handle,33,ref rounded,sizeof(int));
    }
    protected override void WndProc(ref Message m) {
        const int hitTest=0x84;
        base.WndProc(ref m);
        if(TaskbarCreated!=0&&m.Msg==TaskbarCreated&&!exit&&tray.Visible){
            // Recreate this icon only. NotifyIcon also processes the Explorer broadcast.
            BeginInvoke(new Action(delegate {
                if(exit)return;
                try{tray.Visible=false;tray.Visible=true;}catch(Exception){Reveal();}
            }));
        }
        if(m.Msg!=hitTest || WindowState==FormWindowState.Maximized) return;
        Point p=PointToClient(new Point(unchecked((int)(long)m.LParam)));
        int edge=Padding.Left;
        bool l=p.X<edge, r=p.X>=ClientSize.Width-edge, t=p.Y<edge, b=p.Y>=ClientSize.Height-edge;
        int code=t?(l?13:r?14:12):b?(l?16:r?17:15):l?10:r?11:0;
        if(code!=0)m.Result=(IntPtr)code;
    }
    void Zoom(){
        if(WindowState==FormWindowState.Maximized){WindowState=FormWindowState.Normal;return;}
        MaximizedBounds=Screen.FromControl(this).WorkingArea;
        WindowState=FormWindowState.Maximized;
    }
    // Only user clicks on known HTTPS paths can leave the local WebView.
    static string ExternalLink(string value) {
        Uri link;
        if(!Uri.TryCreate(value,UriKind.Absolute,out link) || link.Scheme!=Uri.UriSchemeHttps ||
            !link.IsDefaultPort || link.Host!="nfaaccounts.com" || link.UserInfo.Length!=0 ||
            link.Query.Length!=0 || link.Fragment.Length!=0) return null;
        if(!System.Text.RegularExpressions.Regex.IsMatch(link.AbsolutePath,@"^/(account/[0-9]+|dashboard/orders(/[a-zA-Z0-9_-]+)?)/?$"))return null;
        return "https://nfaaccounts.com"+link.AbsolutePath;
    }
    static bool IsStartup(string value,string executable,bool legacy) {
        if(String.IsNullOrWhiteSpace(value))return false;
        string folder=Path.GetDirectoryName(executable);
        string file=value.Trim().Trim('"');
        if(!legacy)return String.Equals(file,executable,StringComparison.OrdinalIgnoreCase);
        foreach(string alias in new[]{"NFA-Hub.exe","NFA-Hub-App.exe","NFA-Hub-tray.exe"}){
            if(String.Equals(file,Path.Combine(folder,alias),StringComparison.OrdinalIgnoreCase))return true;
        }
        return false;
    }
    void Startup(string action) {
        const string key=@"Software\Microsoft\Windows\CurrentVersion\Run";
        try {
            if(Launcher.Verify){view.CoreWebView2.PostWebMessageAsString("startup:off");return;}
            using(var entry=Registry.CurrentUser.OpenSubKey(key,false)){
                bool old=entry!=null&&IsStartup(entry.GetValue("NFAHub") as string,Application.ExecutablePath,true);
                bool active=entry!=null&&IsStartup(entry.GetValue("Lunverre") as string,Application.ExecutablePath,false);
                if(action!="startup:read"){
                    using(var write=Registry.CurrentUser.CreateSubKey(key)){
                        if(action=="startup:on")write.SetValue("Lunverre","\""+Application.ExecutablePath+"\"");
                        if(action=="startup:off"&&active)write.DeleteValue("Lunverre",false);
                        if(old)write.DeleteValue("NFAHub",false);
                        active=action=="startup:on";
                        old=false;
                    }
                }
                view.CoreWebView2.PostWebMessageAsString(active||old?"startup:on":"startup:off");
            }
        }catch(Exception){view.CoreWebView2.PostWebMessageAsString("startup:error");}
    }
    bool backgroundPaused, recovering, closing, failed;
    DateTime refreshed;
    ToolStripItem statusItem, backgroundItem;
    int recoveries;
    string ErrorCode;
    static readonly int TaskbarCreated=RegisterWindowMessage("TaskbarCreated");
    [DllImport("user32.dll",CharSet=CharSet.Unicode)]
    static extern int RegisterWindowMessage(string message);
    protected override void OnDpiChanged(DpiChangedEventArgs e){
        base.OnDpiChanged(e);
        if(WindowState==FormWindowState.Maximized)MaximizedBounds=Screen.FromControl(this).WorkingArea;
    }
    void StopServer(){
        var child=node;
        node=null;
        if(child==null)return;
        try{
            if(!child.HasExited){
                child.StandardInput.Close();
                if(!child.WaitForExit(6000))throw new TimeoutException();
            }
        }finally{child.Dispose();}
    }
    async Task ReadStartup(Process child){
        string line;
        while((line=await child.StandardOutput.ReadLineAsync())!=null){
            if(exit)return;
            if(line.StartsWith("stage ")){
                switch(line.Substring(6)){
                    case "snapshot":state.Text="Lunverre   ·   Проверяем исходный профиль…";break;
                    case "transferred":state.Text="Lunverre   ·   Сверяем записи и файлы…";break;
                    case "validated":state.Text="Lunverre   ·   Сохраняем профиль…";break;
                    case "reopened":state.Text="Lunverre   ·   Подготавливаем окно…";break;
                }
                continue;
            }
            if(line.StartsWith("error ")){ErrorCode=line.Substring(6);throw new IOException();}
            string[] reply=line.Split(' ');
            if(reply.Length!=2)throw new InvalidDataException();
            var url=new Uri(reply[0]);
            Guid auth,id;
            if(url.Scheme!="http"||url.Host!="127.0.0.1"||!Guid.TryParseExact(url.Fragment.Substring(1),"D",out auth)||!Guid.TryParseExact(reply[1],"D",out id))throw new InvalidDataException();
            string candidate=url.GetLeftPart(UriPartial.Authority);
            using(var client=new System.Net.WebClient()){
                client.Proxy=null;
                string result=await client.DownloadStringTaskAsync(candidate+"/api/health");
                var check=new System.Web.Script.Serialization.JavaScriptSerializer().Deserialize<System.Collections.Generic.Dictionary<string,object>>(result);
                if(!Object.Equals(check["ready"],true)||!Object.Equals(check["appVersion"],"3.2.0")||!Object.Equals(check["apiVersion"],3)||!Object.Equals(check["instanceId"],id.ToString()))throw new InvalidDataException();
            }
            address=reply[0];origin=candidate;
            return;
        }
        throw new EndOfStreamException();
    }
    string Reason(){
        switch(ErrorCode){
            case "disk_full":case "ENOSPC":return "Недостаточно места для проверки и переноса данных. Освободите место на диске.";
            case "profile_in_use":return "Этот профиль уже открыт. Завершите другое приложение или сервер.";
            case "profile_key":return "Не удалось открыть защищённую базу. Проверьте файл lunverre.key, целостность данных и учётную запись Windows. Сохраните исходные файлы.";
            case "source_changed":return "Исходная база изменилась во время переноса. Завершите прежнее приложение, проверьте доступ к исходной базе и повторите запуск.";
            case "EADDRINUSE":return "Настроенный локальный порт занят. Закройте прежний сервер либо проверьте PORT.";
            case "ambiguous_profile":return "Для переноса нужен локальный профиль одного пользователя.";
            case "EACCES":return "Проверьте доступ к каталогу профиля.";
            case "invalid_port":return "Проверьте номер порта в конфигурации.";
            case "empty_profile":case "incomplete_profile":case "legacy_schema":case "unknown_schema":case "bad_archive":
                return "Профиль не прошёл проверку. Сохраните исходные файлы и проверьте формат базы и резервную копию.";
            default:return "Нет связи с локальным сервером. Проверьте доступ к каталогу профиля и программным файлам.";
        }
    }
    async void Recover(bool renderer){
        if(recovering||closing||exit)return;
        recovering=true;
        failed=true;
        try{
            if(Launcher.Verify){Launcher.Fail(new IOException());Quit();return;}
            if(!Visible)Show();
            if(MessageBox.Show(this,renderer?"Не удалось отобразить окно. Перезагрузить его с тем же профилем? Несохранённые изменения могут быть потеряны.":Reason()+"\n\nПовторить запуск? Несохранённые изменения могут быть потеряны.", "Lunverre",MessageBoxButtons.RetryCancel,MessageBoxIcon.Warning)!=DialogResult.Retry){
                if(renderer){OpenBrowser();return;}
                Quit();return;
            }
            ready=false;
            if(view!=null){view.Dispose();view=null;}
            if(!renderer){StopServer();origin=address=null;}
            timer.Start();failed=false;
            await Boot();
        }catch(Exception e){Launcher.Fail(e);Quit();}
        finally{recovering=false;}
    }
    // Persist only window geometry, never server URLs or navigation data.
    string BoundsFile { get {return Path.Combine(Launcher.Home,"window.txt");} }
    static Rectangle FitWindow(Rectangle saved,Rectangle area,Size minimum) {
        int w=Math.Min(area.Width,Math.Max(minimum.Width,saved.Width));
        int h=Math.Min(area.Height,Math.Max(minimum.Height,saved.Height));
        return new Rectangle(Math.Max(area.Left,Math.Min(saved.Left,area.Right-w)),Math.Max(area.Top,Math.Min(saved.Top,area.Bottom-h)),w,h);
    }
    void LoadBounds(){
        try{
            if(!File.Exists(BoundsFile))return;
            string[] fields=File.ReadAllText(BoundsFile).Split(',');
            if(fields.Length!=5)return;
            int[] n=Array.ConvertAll(fields,Int32.Parse);
            Rectangle saved=new Rectangle(n[0],n[1],n[2],n[3]);
            Rectangle area=Screen.FromRectangle(saved).WorkingArea;
            if(!area.IntersectsWith(saved)||n[2]<MinimumSize.Width||n[3]<MinimumSize.Height)return;
            StartPosition=FormStartPosition.Manual;
            Bounds=FitWindow(saved,area,MinimumSize);
            if(n[4]==1)Zoom();
        }catch(Exception){}
    }
    void SaveBounds(){
        try{
            Rectangle b=WindowState==FormWindowState.Normal?Bounds:RestoreBounds;
            if(b.Width<MinimumSize.Width||b.Height<MinimumSize.Height)return;
            string tmp=BoundsFile+".part";
            File.WriteAllText(tmp,String.Join(",",b.X,b.Y,b.Width,b.Height,WindowState==FormWindowState.Maximized?1:0));
            if(File.Exists(BoundsFile))File.Replace(tmp,BoundsFile,null);else File.Move(tmp,BoundsFile);
        }catch(Exception){}
    }
    internal Desktop(){
        Text="Lunverre"; Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        FormBorderStyle=FormBorderStyle.None; Padding=new Padding(5); BackColor=Color.FromArgb(9,9,9); ForeColor=Color.White;
        Font=new Font("Segoe UI",11); StartPosition=FormStartPosition.CenterScreen;
        AutoScaleMode=AutoScaleMode.Dpi; ClientSize=new Size(1330,875); MinimumSize=new Size(600,460);
        Rectangle screen=Screen.PrimaryScreen.WorkingArea;
        Size=new Size(Math.Min(screen.Width,Width),Math.Min(screen.Height,Height));
        LoadBounds();
        Controls.Add(state);
        tray.Text=Launcher.Verify?"Lunverre · QA":"Lunverre";tray.Icon=Icon;
        var menu=new ContextMenuStrip();
        statusItem=menu.Items.Add("Запуск…");statusItem.Enabled=false;
        menu.Items.Add("Открыть Lunverre",null,delegate { Reveal(); });
        var settings=menu.Items.Add("Настройки",null,delegate {Reveal();if(ready&&!browser)view.CoreWebView2.PostWebMessageAsString("settings");});
        backgroundItem=menu.Items.Add("Приостановить фоновые задачи",null,delegate {if(ready&&!browser)view.CoreWebView2.PostWebMessageAsString("toggle-background");});
        var alerts=menu.Items.Add("Уведомления",null,delegate {Reveal();if(ready&&!browser)view.CoreWebView2.PostWebMessageAsString("notifications");});
        var pause=menu.Items.Add("Тишина на час",null,delegate {if(ready&&!browser)view.CoreWebView2.PostWebMessageAsString("pause");});
        menu.Opening+=delegate {
            settings.Enabled=alerts.Enabled=pause.Enabled=backgroundItem.Enabled=ready&&!browser&&!failed;
            backgroundItem.Text=backgroundPaused?"Продолжить фоновые задачи":"Приостановить фоновые задачи";
            statusItem.Text=failed?"Нет связи":!ready?"Запуск…":browser?"В браузере":(backgroundPaused?"Пауза":"Локально")+" · "+refreshed.ToString("HH:mm");
        };
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("Завершить Lunverre",null,delegate { Quit(); });
        tray.ContextMenuStrip=menu;
        tray.DoubleClick+=delegate { Reveal(); };
        tray.BalloonTipClicked+=delegate { Reveal(); if(!browser && ready)view.CoreWebView2.PostWebMessageAsString("notifications"); };
        if(Launcher.Verify && (Launcher.Mode=="probe" || Launcher.Mode=="shell" || Launcher.Mode=="measure" || Launcher.Mode=="idle")){
            ShowInTaskbar=false;
            Opacity=0;
        }
        if(Launcher.Mode!="probe")tray.Visible=true;
        if(Launcher.Mode=="shell")tray.BalloonTipShown+=delegate {testBalloonShown=true;};
        timer.Tick+=delegate {
            if (Launcher.Activate.WaitOne(0)) Reveal();
            if (Launcher.Verify && Launcher.Mode!="idle" && ++ticks>360) { Quit();return; }
            if (ready&&node!=null && node.HasExited && !exit&&!failed) {
                timer.Stop();ErrorCode="offline";Recover(false);
            }
        };
        timer.Start();
        Shown+=async delegate { await Boot(); };
    }
    void Reveal(){
        if(browser){ OpenBrowser();return; }
        Show(); if(WindowState==FormWindowState.Minimized)WindowState=FormWindowState.Normal;
        if(!Launcher.Verify){Activate(); if(view!=null)view.Focus();}
    }
    bool requestedQuit;
    void Quit(){requestedQuit=true;Close();}
    async void ConfirmExit(){
        try{
            string dirty=await view.ExecuteScriptAsync("!!document.querySelector('dialog[open] form,dialog[open] textarea,dialog[open] input[type=password],.editing,.progress')");
            if(dirty=="true"){
                Reveal();
                if(MessageBox.Show(this,"Есть несохранённые изменения или незавершённая операция. Выйти из Lunverre?","Lunverre",MessageBoxButtons.YesNo,MessageBoxIcon.Question,MessageBoxDefaultButton.Button2)!=DialogResult.Yes){requestedQuit=false;return;}
            }
        }catch(Exception){}
        finally{closing=false;}
        exit=true;Close();
    }
    protected override void OnFormClosing(FormClosingEventArgs e){
        if(!exit&&!requestedQuit&&!quitOnClose&&e.CloseReason==CloseReason.UserClosing&&tray.Visible&&ready){
            e.Cancel=true;SaveBounds();Hide();
            string hint=Path.Combine(Launcher.Home,"tray-hint");
            if(!Launcher.Verify&&!File.Exists(hint)){
                try{
                    tray.ShowBalloonTip(4500,"Lunverre","Приложение осталось в трее. Для выхода выберите «Завершить Lunverre» в меню значка.",ToolTipIcon.Info);
                    File.WriteAllText(hint,"1");
                }catch(Exception){Reveal();}
            }
            return;
        }
        if(!exit&&ready&&!failed&&!Launcher.Verify&&!browser&&e.CloseReason==CloseReason.UserClosing){
            e.Cancel=true;if(!closing){closing=true;BeginInvoke(new Action(ConfirmExit));}return;
        }
        if(ready&&!browser)SaveBounds();
        exit=true;timer.Stop();tray.Visible=false;tray.Dispose();
        if(view!=null)view.Dispose();
        try{StopServer();}catch(Exception shutdownError){Launcher.Fail(shutdownError);}
        base.OnFormClosing(e);
    }
    void OpenBrowser(){
        try{
            Process.Start(new ProcessStartInfo(address){UseShellExecute=true});
            ready=true;browser=true;Hide();
        }catch(Exception e){Launcher.Fail(e);Quit();}
    }
    bool Available(){
        try{return !String.IsNullOrEmpty(CoreWebView2Environment.GetAvailableBrowserVersionString(null));}
        catch(WebView2RuntimeNotFoundException){return false;}
    }
    async Task Boot(){
        try{
            if(address==null){
            ErrorCode=null;
            var info=new ProcessStartInfo(Path.Combine(Launcher.AppDir,"node.exe"),"--no-warnings lunverre/server/index.js --desktop");
            info.WorkingDirectory=Launcher.AppDir;info.UseShellExecute=false;info.CreateNoWindow=true;
            info.RedirectStandardInput=true;info.RedirectStandardOutput=true;
            info.EnvironmentVariables.Remove("NODE_OPTIONS");
            if(Launcher.Verify){
                info.EnvironmentVariables["LUNVERRE_PORT"]="0";
                info.EnvironmentVariables["LUNVERRE_NFA_SCAN"]="0";
                info.EnvironmentVariables["LUNVERRE_DATA"]=Path.Combine(Launcher.Home,"data");
            }
            node=Process.Start(info);
            await ReadStartup(node);
            if(exit)return;
            }
            if(Launcher.Browser){OpenBrowser();return;}
            try {
                if(!Available()&&!Launcher.Verify){
                    var answer=MessageBox.Show("Для окна Lunverre требуется Microsoft Edge WebView2. Установить с сайта Microsoft?\n«Нет» открывает локальную версию в браузере.","Lunverre",MessageBoxButtons.YesNoCancel);
                    if(answer==DialogResult.Cancel){Quit();return;}
                    if(answer==DialogResult.No){OpenBrowser();return;}
                    state.Text="Устанавливаем Microsoft Edge WebView2…";
                    await Task.Run(delegate {
                        using(var setup=Process.Start(new ProcessStartInfo(Path.Combine(Launcher.AppDir,"MicrosoftEdgeWebview2Setup.exe"),"/install"){UseShellExecute=true}))setup.WaitForExit();
                    });
                }
                if(!Available())throw new InvalidOperationException();
                var env=await CoreWebView2Environment.CreateAsync(null,Path.Combine(Launcher.Home,"webview"),null);
                view=new WebView2 {Dock=DockStyle.Fill,DefaultBackgroundColor=BackColor};
                Controls.Add(view);view.BringToFront();
                await view.EnsureCoreWebView2Async(env);
                var core=view.CoreWebView2;
                try{core.Settings.IsNonClientRegionSupportEnabled=true;}catch(NotImplementedException){FormBorderStyle=FormBorderStyle.Sizable;}
                core.Settings.AreHostObjectsAllowed=false;
                core.Settings.AreDevToolsEnabled=false;
                core.Settings.AreDefaultContextMenusEnabled=false;
                core.NavigationStarting+=(s,e)=>{if(!e.Uri.StartsWith(origin+"/",StringComparison.Ordinal))e.Cancel=true;};
                core.NewWindowRequested+=(s,e)=>{
                    e.Handled=true;
                    if(!e.IsUserInitiated || Launcher.Verify)return;
                    string destination=ExternalLink(e.Uri);
                    if(destination==null)return;
                    try{Process.Start(new ProcessStartInfo(destination){UseShellExecute=true});}
                    catch(System.ComponentModel.Win32Exception){core.PostWebMessageAsString("external:error");}
                };
                core.ProcessFailed+=(s,e)=>{if(e.ProcessFailedKind==CoreWebView2ProcessFailedKind.BrowserProcessExited||e.ProcessFailedKind==CoreWebView2ProcessFailedKind.RenderProcessExited)BeginInvoke(new Action(()=>Recover(true)));};
                core.WebMessageReceived+=(s,e)=>{
                    if(!e.Source.StartsWith(origin+"/",StringComparison.Ordinal))return;
                    string key;
                    try{key=e.TryGetWebMessageAsString();}catch(ArgumentException){return;}
                    if(key=="background:paused"||key=="background:running"){backgroundPaused=key=="background:paused";return;}
                    if(key=="startup:read"||key=="startup:on"||key=="startup:off"){Startup(key);return;}
                    if(key=="notice"){ShowNotice();return;}
                    if(key=="close"){BeginInvoke(new Action(Close));return;}
                    if(key=="min"){WindowState=FormWindowState.Minimized;return;}
                    if(key=="zoom"){Zoom();return;}
                    if(key!="tray"&&key!="exit")return;
                    quitOnClose=key=="exit";ready=true;refreshed=DateTime.Now;
                    if(Launcher.Verify&&!verifying){verifying=true;VerifyWindow();}
                };
                core.Navigate(address);
            } catch(Exception){
                if(Launcher.Verify)throw;
                if(MessageBox.Show("Не удалось создать окно WebView2. Открыть локальную версию в браузере?","Lunverre",MessageBoxButtons.YesNo)==DialogResult.Yes)OpenBrowser();
                else Quit();
            }
        }catch(Exception e){
            if(exit)return;
            if(Launcher.Verify){Launcher.Fail(e);Quit();return;}
            if(++recoveries<=2 &&MessageBox.Show(this,Reason(),"Lunverre",MessageBoxButtons.RetryCancel,MessageBoxIcon.Warning)==DialogResult.Retry){
                StopServer();address=origin=null;
                BeginInvoke(new Action(async delegate { if(!exit)await Boot(); }));
            }else{MessageBox.Show(Reason(),"Lunverre",MessageBoxButtons.OK,MessageBoxIcon.Error);Quit();}
        }
    }
    protected override bool ShowWithoutActivation {get{return Launcher.Verify;}}
    void ShowNotice(){
        if(Visible || !tray.Visible || exit || closing || !ready || failed || (Launcher.Verify && Launcher.Mode!="shell"))return;
        try {
            tray.ShowBalloonTip(3000,Launcher.Verify?"Lunverre · QA":"Lunverre",Launcher.Verify?"Проверка уведомлений":"В центре уведомлений есть изменения",ToolTipIcon.None);
            if(Launcher.Verify)testNotices++;
        }catch(System.ComponentModel.Win32Exception){
            // The journal remains the source of truth when Explorer is restarting.
            if(Launcher.Verify)throw;
        }
    }
    async Task TestShell(){
        await WaitForPage();
        if(!tray.Visible || !Visible)throw new InvalidOperationException();
        foreach(var area in new[]{new Rectangle(-1920,0,1920,1040),new Rectangle(0,-960,1280,920),new Rectangle(0,0,800,540)}){
            if(!area.Contains(FitWindow(new Rectangle(1400,950,1870,1300),area,MinimumSize)))throw new InvalidDataException();
            if(!area.Contains(FitWindow(new Rectangle(-2150,-2200,320,240),area,MinimumSize)))throw new InvalidDataException();
        }
        LogMetric("screens "+Screen.AllScreens.Length+" dpi "+DeviceDpi);
        ShowNotice();
        if(testNotices!=0)throw new InvalidDataException();
        var saved=Bounds;
        Close();
        await Task.Delay(350);
        if(Visible||!tray.Visible||node.HasExited)throw new InvalidOperationException();
        using(var client=new System.Net.WebClient()){
            client.Proxy=null;
            client.Headers.Add("X-Lunverre",new Uri(address).Fragment.Substring(1));
            client.Headers.Add("Content-Type","application/json");
            await client.UploadStringTaskAsync(origin+"/api/entry","POST","{\"title\":\"QA\"}");
        }
        for(int i=0;i<80 && !testBalloonShown;i++)await Task.Delay(100);
        if(testNotices!=1)throw new InvalidDataException();
        LogMetric("notice "+testNotices+" shown "+testBalloonShown);
        Reveal();
        await Task.Delay(400);
        if(!Visible||Bounds!=saved||node.HasExited||!File.Exists(BoundsFile))throw new InvalidOperationException();
        LogMetric("restore ok");
    }
    void LogMetric(string text) {
        File.AppendAllText(Path.Combine(Launcher.Home,"metrics.txt"),text+Environment.NewLine);
    }
    async Task WaitForPage(){
        for(int i=0;i<80;i++){
            if(await view.ExecuteScriptAsync("!!document.querySelector('.hero')")== "true")return;
            await Task.Delay(35);
        }
        throw new TimeoutException();
    }
    async Task Measure(){
        await WaitForPage();
        LogMetric("open "+Launcher.Elapsed.ElapsedMilliseconds);
        if(ExternalLink("https://nfaaccounts.com/dashboard/orders")==null || ExternalLink("https://nfaaccounts.com/account/12")==null ||
            ExternalLink("https://example.org/account/12")!=null || ExternalLink("http://nfaaccounts.com/account/12")!=null ||
            ExternalLink("https://nfaaccounts.com/account/12?extra=1")!=null)throw new InvalidOperationException();
        if(Launcher.Mode=="probe")return;
        if(!IsStartup("\"C:\\App\\NFA-Hub-App.exe\"","C:\\App\\Lunverre.exe",true)||IsStartup(null,Application.ExecutablePath,true)||IsStartup("C:\\Elsewhere\\NFA-Hub.exe","C:\\App\\Lunverre.exe",true))throw new InvalidOperationException();
        await Task.Delay(2400);
        if(Launcher.Mode=="idle"){
            Hide();
            var clock=Stopwatch.StartNew();
            LogMetric("idle "+Process.GetCurrentProcess().Id+" "+node.Id);
            for(int i=0;i<11;i++){
                await Task.Delay(60000);
                if(!ready||node.HasExited||exit)throw new IOException();
                if(await view.ExecuteScriptAsync("!!document.querySelector('.hero')")!="true")throw new InvalidOperationException();
                using(var client=new System.Net.WebClient()){
                    client.Proxy=null;
                    client.Headers.Add("X-Lunverre",new Uri(address).Fragment.Substring(1));
                    var ping=client.DownloadStringTaskAsync(origin+"/api/me");
                    if(await Task.WhenAny(ping,Task.Delay(10000))!=ping){client.CancelAsync();throw new TimeoutException();}
                    var data=new System.Web.Script.Serialization.JavaScriptSerializer().Deserialize<System.Collections.Generic.Dictionary<string,object>>(await ping);
                    if(!data.ContainsKey("prefs")||data["lastError"]!=null)throw new InvalidDataException();
                }
                node.Refresh();
                LogMetric("alive "+clock.ElapsedMilliseconds+" "+(Process.GetCurrentProcess().TotalProcessorTime+node.TotalProcessorTime).TotalMilliseconds.ToString(System.Globalization.CultureInfo.InvariantCulture));
            }
            LogMetric("complete "+clock.ElapsedMilliseconds);return;
        }
        for(int i=0;i<50;i++){
            Hide();
            await Task.Delay(100);
            var watch=Stopwatch.StartNew();
            Reveal();
            while(await view.ExecuteScriptAsync("!!document.querySelector('.hero') && document.visibilityState==='visible'")!="true"){
                if(!Visible||watch.ElapsedMilliseconds>3000)throw new InvalidOperationException();
                await Task.Delay(10);
            }
            LogMetric("tray "+watch.ElapsedMilliseconds);
            await Task.Delay(95);
        }
        Hide();
        using(var duplicate=Process.Start(new ProcessStartInfo(Application.ExecutablePath,"--verify --probe"){UseShellExecute=false,CreateNoWindow=true,WindowStyle=ProcessWindowStyle.Hidden})){
            if(!await Task.Run(()=>duplicate.WaitForExit(6000))||duplicate.ExitCode!=0)throw new InvalidOperationException();
        }
        await Task.Delay(650);
        if(!Visible)throw new InvalidOperationException();
        LogMetric("activation ok");
        for(int i=-100;i<100;i++){
            if(i==0){await Task.Delay(2000);LogMetric("memory-start "+Process.GetCurrentProcess().Id);}
            await view.ExecuteScriptAsync("document.querySelectorAll('nav button')["+(new int[]{2,3,4,0})[(i+100)%4]+"].click()");
            await Task.Delay(180);
        }
        await Task.Delay(2000);
        LogMetric("memory-end "+Process.GetCurrentProcess().Id);
        await Task.Delay(1800);
    }
    async void VerifyWindow(){
        try{
            if(Launcher.Mode=="shell"){await TestShell();Launcher.Passed=true;return;}
            if(Launcher.Mode!="verify"){await Measure();Launcher.Passed=true;return;}
            await Task.Delay(600);
            string start=await view.ExecuteScriptAsync("!!document.querySelector('.hero')");
            if(start!="true")throw new InvalidDataException();
            using(var stream=File.Create(Path.Combine(Launcher.Home,"window.png")))await view.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,stream);
            await view.ExecuteScriptAsync("document.querySelector('.hero .primary').click()");
            await Task.Delay(750);
            foreach(string stage in new string[]{"initial","warm"}){
                await view.ExecuteScriptAsync(@"(()=>{
                const frames=[],long=[];
                let last,stop=false;
                const observer=new PerformanceObserver(e=>long.push(...e.getEntries().map(t=>t.duration)));
                observer.observe({type:'longtask'});
                function tick(t){if(last)frames.push(t-last);last=t;if(!stop)requestAnimationFrame(tick)}
                requestAnimationFrame(tick);
                window.measureDone=()=>{stop=true;observer.disconnect();frames.sort((a,b)=>a-b);return {count:frames.length,p95:frames[Math.floor(frames.length*.95)],max:frames.at(-1),over25:frames.filter(x=>x>25).length,long,glass:!!document.querySelector('header canvas')}};
            })()");
                foreach(int i in new int[]{2,3,4,0,2,3,4,0,2,3,4,0}){
                    await view.ExecuteScriptAsync("document.querySelectorAll('nav button')["+i+"].click()");
                    await Task.Delay(350);
                }
                File.WriteAllText(Path.Combine(Launcher.Home,stage+".json"),await view.ExecuteScriptAsync("window.measureDone()"));
            }
            using(var stream=File.Create(Path.Combine(Launcher.Home,"overview.png")))await view.CoreWebView2.CapturePreviewAsync(CoreWebView2CapturePreviewImageFormat.Png,stream);
            await view.ExecuteScriptAsync("document.querySelectorAll('.brand .traffic button')[2].click()");
            await Task.Delay(350);
            if(WindowState!=FormWindowState.Maximized)throw new InvalidOperationException();
            Zoom();
            await view.ExecuteScriptAsync("document.querySelectorAll('nav button')[2].click()");
            await Task.Delay(500);
            await view.ExecuteScriptAsync("(()=>{const el=document.querySelector('.search input');Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,'QA');el.dispatchEvent(new Event('input',{bubbles:true}))})()");
            await Task.Delay(400);
            Rectangle before=Bounds;
            await view.ExecuteScriptAsync("document.querySelector('.brand .traffic button').click()");await Task.Delay(350);if(Visible||node.HasExited)throw new InvalidOperationException();
            await Task.Delay(8500);
            Reveal();
            string result=await view.ExecuteScriptAsync("document.querySelector('.search input').value==='QA'");
            if(result!="true"||node.HasExited||!Visible||Bounds!=before||!File.Exists(BoundsFile))throw new InvalidDataException();
            File.WriteAllText(Path.Combine(Launcher.Home,"check.txt"),"WebView2 "+view.CoreWebView2.Environment.BrowserVersionString+" tray 8500ms, restored input");
            Launcher.Passed=true;
        }catch(Exception e){Launcher.Fail(e);}
        finally{Quit();}
    }
}

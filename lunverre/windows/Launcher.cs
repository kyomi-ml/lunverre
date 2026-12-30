using System;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using System.Security.Cryptography;
using System.Diagnostics;

[assembly: AssemblyTitle("Lunverre")]
[assembly: AssemblyProduct("Lunverre")]
[assembly: AssemblyCompany("Lunverre")]
[assembly: AssemblyVersion("3.2.0.0")]
[assembly: AssemblyFileVersion("3.2.0.0")]

internal static class Launcher
{
    [DllImport("kernel32", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool SetDllDirectory(string path);

    internal static string Home;
    internal static string AppDir;
    internal static bool Verify;
    internal static EventWaitHandle Activate;
    internal static bool Passed;
    internal static string Mode;
    internal static bool Browser;
    internal static readonly Stopwatch Elapsed=Stopwatch.StartNew();

    [STAThread]
    static int Main(string[] args)
    {
        Verify = Array.IndexOf(args, "--verify") >= 0;
        Browser = !Verify && Array.IndexOf(args,"--browser")>=0;
        Mode=Verify && Array.IndexOf(args,"--probe")>=0?"probe":Verify&&Array.IndexOf(args,"--measure")>=0?"measure":Verify&&Array.IndexOf(args,"--idle")>=0?"idle":"verify";
        if(Verify && Array.IndexOf(args,"--shell")>=0)Mode="shell";
        Guid group;
        if(!Verify||!Guid.TryParseExact(Environment.GetEnvironmentVariable("LUNVERRE_QA_ID"),"N",out group))group=Guid.NewGuid();
        Home = Verify ? Path.Combine(Path.GetTempPath(), "Lunverre-QA-" + group.ToString("N"))
            : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Lunverre");
        Directory.CreateDirectory(Home);
        string name = @"Local\Lunverre.3." + System.Security.Principal.WindowsIdentity.GetCurrent().User.Value;
        if (Verify) name += "." + group.ToString("N");
        using (Activate = new EventWaitHandle(false,EventResetMode.AutoReset,name+".show"))
        using (Mutex owner = new Mutex(false, name))
        {
            try {
                try { if (!owner.WaitOne(0)) { Activate.Set(); return 0; } } catch (AbandonedMutexException) {}
                if(!Verify) {
                    Mutex previous;
                    if(Mutex.TryOpenExisting(@"Local\NFAHubTray",out previous)){
                        previous.Dispose();
                        MessageBox.Show("Завершите NFA Hub через значок в трее и снова откройте Lunverre. Профиль не изменён.","Lunverre",MessageBoxButtons.OK,MessageBoxIcon.Information);
                        return 3;
                    }
                }
                Extract();
                if (!SetDllDirectory(AppDir)) throw new IOException("WebView2Loader");
                AppDomain.CurrentDomain.AssemblyResolve += delegate(object sender, ResolveEventArgs e) {
                    var n = new AssemblyName(e.Name).Name;
                    if (n != "Microsoft.Web.WebView2.Core" && n != "Microsoft.Web.WebView2.WinForms") return null;
                    return Assembly.LoadFrom(Path.Combine(AppDir,n+".dll"));
                };
                Application.EnableVisualStyles();
                Application.SetCompatibleTextRenderingDefault(false);
                Run();
                return Verify && !Passed ? 2 : 0;
            } catch (Exception e) {
                Fail(e);
                return 1;
            }
        }
    }

    [System.Runtime.CompilerServices.MethodImpl(System.Runtime.CompilerServices.MethodImplOptions.NoInlining)]
    static void Run() { Application.Run(new Desktop()); }

    internal static void Fail(Exception e) {
        File.WriteAllText(Path.Combine(Home,"launch.log"),DateTime.UtcNow.ToString("s")+" "+e.GetType().Name+" "+e.HResult);
        if (!Verify) MessageBox.Show("Не удалось открыть приложение. Проверьте доступ к профилю и установку WebView2.\n"+e.GetType().Name,"Lunverre",MessageBoxButtons.OK,MessageBoxIcon.Error);
    }

    static bool Complete(string hash) {
        try {
            if(File.ReadAllText(Path.Combine(AppDir,"complete"))!=hash)return false;
            using(var s=Assembly.GetExecutingAssembly().GetManifestResourceStream("FileHashes"))
            using(var reader=new StreamReader(s))
            using(var sha=SHA256.Create()){
                string line;
                int count=0;
                while((line=reader.ReadLine())!=null) {
                    if(line.Length<=66)return false;
                    string path=Path.Combine(AppDir,line.Substring(66));
                    using(var file=File.OpenRead(path)){
                        if(!String.Equals(BitConverter.ToString(sha.ComputeHash(file)).Replace("-",""),line.Substring(0,64),StringComparison.OrdinalIgnoreCase))return false;
                    }
                    count++;
                }
                return count>12;
            }
        }catch(IOException){return false;}
    }
    static void Extract()
    {
        using (var stream = Assembly.GetExecutingAssembly().GetManifestResourceStream("Payload"))
        using (var sha = SHA256.Create()) {
            string hash = BitConverter.ToString(sha.ComputeHash(stream)).Replace("-","");
            AppDir = Path.Combine(Home,"app","3.2.0-"+hash.Substring(0,20));
            if(Complete(hash))return;
            stream.Position = 0;
            string temp = AppDir + "." + Guid.NewGuid().ToString("N");
            Directory.CreateDirectory(temp);
            using (var zip = new ZipArchive(stream, ZipArchiveMode.Read)) {
                foreach (var e in zip.Entries) {
                    if (String.IsNullOrEmpty(e.Name)) continue;
                    string dest = Path.GetFullPath(Path.Combine(temp,e.FullName));
                    if (!dest.StartsWith(temp+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase)) throw new InvalidDataException();
                    Directory.CreateDirectory(Path.GetDirectoryName(dest));
                    e.ExtractToFile(dest);
                }
            }
            File.WriteAllText(Path.Combine(temp,"complete"),hash);
            if (Directory.Exists(AppDir)) Directory.Move(AppDir,temp+".previous");
            Directory.Move(temp,AppDir);
            if(!Complete(hash))throw new InvalidDataException("payload");
        }
    }
}

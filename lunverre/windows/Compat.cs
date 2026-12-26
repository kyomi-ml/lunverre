using System;
using System.IO;
using System.Diagnostics;
using System.Reflection;
using System.Windows.Forms;
[assembly: AssemblyTitle("Lunverre compatibility shortcut")]
[assembly: AssemblyProduct("Lunverre")]
[assembly: AssemblyVersion("3.0.0.0")]
[assembly: AssemblyFileVersion("3.0.0.0")]
internal static class Compat {
    [STAThread]
    static int Main(string[] args) {
        string file=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"Lunverre.exe");
        bool verify=Array.IndexOf(args,"--verify")>=0;
        try {
            string mode=verify?"--verify --probe":"";
            using(var target=Process.Start(new ProcessStartInfo(file,mode){UseShellExecute=false,WorkingDirectory=Path.GetDirectoryName(file)})){
                if(verify){if(!target.WaitForExit(30000))return 2;return target.ExitCode;}
            }
            return 0;
        }catch(Exception){
            if(!verify)MessageBox.Show("Установка Lunverre неполна. Запустите восстановление приложения.","Lunverre");
            return 1;
        }
    }
}

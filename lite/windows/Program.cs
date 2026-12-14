using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Security.Cryptography;
using System.Threading;
using System.Windows.Forms;

static class Program
{
    internal static readonly string BasePath = AppDomain.CurrentDomain.BaseDirectory;
    internal static readonly string ProfileParent = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "AutoMsg Lite");
    internal static readonly string Profile = Path.Combine(ProfileParent, "data");

    internal static byte[] MasterKey()
    {
        Directory.CreateDirectory(ProfileParent);
        string file = Path.Combine(ProfileParent, "key.dpapi");
        if (File.Exists(file)) {
            byte[] existing = ProtectedData.Unprotect(File.ReadAllBytes(file), null, DataProtectionScope.CurrentUser);
            if (existing.Length != 32) { Array.Clear(existing, 0, existing.Length); throw new InvalidDataException("密钥格式无效"); }
            return existing;
        }
        if (Directory.Exists(Profile) && Directory.GetFileSystemEntries(Profile).Length != 0)
            throw new InvalidDataException("已有数据但系统密钥缺失，不能重新生成");
        byte[] key = new byte[32];
        using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(key);
        byte[] encrypted = ProtectedData.Protect(key, null, DataProtectionScope.CurrentUser);
        try {
            using (var stream = new FileStream(file, FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
                stream.Write(encrypted, 0, encrypted.Length);
                stream.Flush(true);
            }
            return key;
        } catch { Array.Clear(key, 0, key.Length); throw; }
    }

    static string Quote(string value) {
        // The two path arguments are Windows filesystem paths and cannot contain quotes.
        return "\"" + value + "\"";
    }

    static void CleanNodeEnvironment(ProcessStartInfo info) {
        info.EnvironmentVariables.Remove("NODE_OPTIONS");
        info.EnvironmentVariables.Remove("NODE_PATH");
    }

    // Do not search the current working directory or execute a shell.
    internal static string SystemNode() {
        var dirs = new System.Collections.Generic.List<string>();
        string nvm = Environment.GetEnvironmentVariable("NVM_SYMLINK");
        dirs.AddRange((Environment.GetEnvironmentVariable("PATH") ?? "").Split(';'));
        if (!String.IsNullOrEmpty(nvm)) dirs.Add(nvm);
        dirs.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), "nodejs"));
        dirs.Add(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Programs", "nodejs"));
        var seen = new System.Collections.Generic.HashSet<string>(StringComparer.OrdinalIgnoreCase);
        foreach (string raw in dirs) {
            try {
                string dir = raw.Trim().Trim('"');
                if (!Path.IsPathRooted(dir) || dir.Length < 3 || dir[1] != ':') continue;
                string node = Path.GetFullPath(Path.Combine(dir, "node.exe"));
                if (node.StartsWith(BasePath, StringComparison.OrdinalIgnoreCase) || !seen.Add(node) || !File.Exists(node)) continue;
                var info = new ProcessStartInfo(node, "-e \"if(!['24','26'].includes(process.versions.node.split('.')[0])||process.arch!=='x64')process.exit(1);require('node:sqlite')\"") {
                    UseShellExecute = false, CreateNoWindow = true,
                    WorkingDirectory = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),
                    RedirectStandardOutput = true, RedirectStandardError = true
                };
                CleanNodeEnvironment(info);
                using (var p = Process.Start(info)) {
                    p.BeginOutputReadLine(); p.BeginErrorReadLine();
                    if (!p.WaitForExit(3000)) { try { p.Kill(); } catch {} continue; }
                    if (p.ExitCode == 0) return node;
                }
            } catch {}
        }
        throw new InvalidOperationException("未找到可用的 Node.js 24 或 26 (Windows x64)。请安装 Node.js 后重新打开 AutoMsg：https://nodejs.org/");
    }

    internal static ProcessStartInfo HostInfo(string args) {
        string root = Path.Combine(BasePath, "resources");
        var info = new ProcessStartInfo(SystemNode(),
            Quote(Path.Combine(root, "app", "scripts", "lite-host.cjs")) + " " + args) {
            WorkingDirectory = Path.Combine(root, "app"), UseShellExecute = false,
            CreateNoWindow = true
        };
        CleanNodeEnvironment(info);
        return info;
    }

    internal static ProcessStartInfo ManagedInfo(int port) {
        ProcessStartInfo info = HostInfo("--data-dir " + Quote(Profile) + " --key-stdin --control-stdin --managed --port " + port);
        info.RedirectStandardInput = true;
        info.RedirectStandardOutput = true;
        info.RedirectStandardError = true;
        return info;
    }

    [STAThread]
    static int Main(string[] args) {
        if (args.Length == 2 && args[0] == "--verify-node-major") {
            try {
                var info = new ProcessStartInfo(SystemNode(), "--version") { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true };
                CleanNodeEnvironment(info);
                using (var p = Process.Start(info)) {
                    string version = p.StandardOutput.ReadToEnd().Trim();
                    p.WaitForExit();
                    return p.ExitCode == 0 && version.StartsWith("v" + args[1] + ".", StringComparison.Ordinal) ? 0 : 1;
                }
            } catch { return 1; }
        }
        if (args.Length == 1 && args[0] == "--self-test") {
            try {
                byte[] key = new byte[32]; using (var rng = RandomNumberGenerator.Create()) rng.GetBytes(key);
                byte[] roundtrip = ProtectedData.Unprotect(ProtectedData.Protect(key, null, DataProtectionScope.CurrentUser), null, DataProtectionScope.CurrentUser);
                for (int i = 0; i < key.Length; i++) if (key[i] != roundtrip[i]) return 1;
                Array.Clear(key, 0, key.Length); Array.Clear(roundtrip, 0, roundtrip.Length);
                using (var p = Process.Start(HostInfo("--self-test"))) { p.WaitForExit(); return p.ExitCode; }
            } catch { return 1; }
        }
        bool created;
        using (var mutex = new Mutex(true, @"Local\pet.tmd.automsg.lite", out created)) {
            if (!created) return 0;
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            using (var tray = new TrayContext()) Application.Run(tray);
            mutex.ReleaseMutex();
        }
        return 0;
    }
}

sealed class TrayContext : ApplicationContext
{
    readonly Control dispatcher = new Control();
    readonly NotifyIcon tray = new NotifyIcon();
    readonly ToolStripMenuItem open = new ToolStripMenuItem("打开管理后台");
    readonly ToolStripMenuItem status = new ToolStripMenuItem("服务启动中");
    readonly ToolStripMenuItem quit = new ToolStripMenuItem("退出");
    Process child;
    Uri address;
    bool quitting;
    int port;

    internal TrayContext() {
        var handle = dispatcher.Handle;
        var menu = new ContextMenuStrip();
        open.Enabled = false; status.Enabled = false;
        menu.Items.Add(open); menu.Items.Add(status); menu.Items.Add(new ToolStripSeparator()); menu.Items.Add(quit);
        open.Click += delegate { OpenPanel(); }; quit.Click += delegate { Quit(); };
        tray.Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath) ?? SystemIcons.Application; tray.Text = "AutoMsg"; tray.ContextMenuStrip = menu; tray.Visible = true;
        tray.DoubleClick += delegate { OpenPanel(); };
        dispatcher.BeginInvoke(new Action(StartHost));
    }

    void Post(Action action) {
        try { if (!dispatcher.IsDisposed) dispatcher.BeginInvoke(action); } catch (InvalidOperationException) {}
    }

    void StartHost() {
        if (quitting) { ExitThread(); return; }
        status.Text = "服务启动中"; open.Enabled = false; address = null;
        byte[] key = null;
        Process p = null;
        try {
            key = Program.MasterKey();
            p = new Process { StartInfo = Program.ManagedInfo(port), EnableRaisingEvents = true };
            p.OutputDataReceived += (s, e) => { if (e.Data != null) Post(() => ReadLine(p, e.Data)); };
            p.ErrorDataReceived += (s, e) => {}; // Drain errors without retaining credential-bearing diagnostics.
            p.Exited += (s, e) => Post(() => Finished(p));
            child = p;
            if (!p.Start()) throw new InvalidOperationException("服务启动失败");
            p.BeginOutputReadLine(); p.BeginErrorReadLine();
            p.StandardInput.BaseStream.Write(key, 0, key.Length); p.StandardInput.BaseStream.Flush();
        } catch (Exception error) {
            status.Text = "启动失败";
            if (p != null) {
                try { p.StandardInput.Close(); } catch {}
                try { if (p.HasExited) { if (child == p) child = null; p.Dispose(); } } catch { if (child == p) child = null; p.Dispose(); }
            }
            MessageBox.Show(error is InvalidOperationException && error.Message.StartsWith("未找到可用的 Node.js 24", StringComparison.Ordinal) ? error.Message : "无法启动 AutoMsg，请检查系统密钥及数据目录。", "AutoMsg", MessageBoxButtons.OK, MessageBoxIcon.Error);
        } finally { if (key != null) Array.Clear(key, 0, key.Length); }
    }

    void ReadLine(Process p, string line) {
        const string prefix = "AutoMsg Lite: ";
        if (child != p || quitting || !line.StartsWith(prefix, StringComparison.Ordinal)) return;
        Uri url;
        if (Uri.TryCreate(line.Substring(prefix.Length), UriKind.Absolute, out url) && url.Scheme == "http" &&
            url.Host == "127.0.0.1" && url.Port > 0 && url.Port <= 65535 && url.UserInfo == "" &&
            url.AbsolutePath == "/" && url.Query == "" && url.Fragment == "") {
            address = url; port = url.Port; status.Text = "服务运行中"; open.Enabled = true;
        }
    }

    void Finished(Process p) {
        if (child != p) return;
        int code = p.ExitCode;
        child = null; address = null; open.Enabled = false; p.Dispose();
        status.Text = "服务已停止 (" + code + ")";
        if (quitting) ExitThread();
        else if (code == 75) StartHost();
    }

    void OpenPanel() {
        if (address == null || quitting) return;
        try { Process.Start(new ProcessStartInfo(address.AbsoluteUri) { UseShellExecute = true }); }
        catch { status.Text = "无法打开浏览器"; }
    }

    void Quit() {
        if (quitting) return;
        quitting = true; open.Enabled = false; quit.Enabled = false;
        status.Text = "等待业务空闲后退出";
        if (child == null) { ExitThread(); return; }
        try { child.StandardInput.Close(); } catch (IOException) {}
        catch (InvalidOperationException) {}
    }

    protected override void ExitThreadCore() {
        tray.Visible = false; tray.Dispose(); dispatcher.Dispose(); base.ExitThreadCore();
    }
}

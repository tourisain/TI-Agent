// TI Agent 的 Windows 内核沙箱启动器。
//
// 职责只有两件，都是内核强制的：
// 1. 把子进程放进 Job Object：同时活动进程数、整棵进程树的内存上限、超时后杀掉整棵树、
//    以及主进程退出时（句柄关闭）连带清干净，不留孤儿进程。
// 2. 以当前完整性级别启动子进程 —— 完整性级别由外部准备好：把本程序与项目目录标成
//    Low（低完整性），子进程继承本程序的级别，于是内核层面禁止它写任何普通完整性对象
//    （用户文档、AppData、Program Files、HKLM 全部写不了）。
//
// 不用 Process.Start：进程要先挂起（CREATE_SUSPENDED），加入 Job Object 后再恢复，
// 否则子进程有机会在入 job 之前 fork 出逃逸的孙进程。
//
// 构建：scripts/build-sandbox-launcher.ts（用 Windows 自带的 csc.exe，零工具链安装）。

using System;
using System.Collections;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

namespace TiAgent
{
    internal static class Program
    {
        const uint JOB_OBJECT_LIMIT_ACTIVE_PROCESS = 0x00000008;
        const uint JOB_OBJECT_LIMIT_JOB_MEMORY = 0x00000200;
        const uint JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE = 0x00002000;
        const int JobObjectExtendedLimitInformation = 9;
        const uint CREATE_SUSPENDED = 0x00000004;
        const uint CREATE_UNICODE_ENVIRONMENT = 0x00000400;
        const uint STARTF_USESTDHANDLES = 0x00000100;
        const uint INFINITE = 0xFFFFFFFF;
        const uint WAIT_OBJECT_0 = 0x00000000;
        const uint WAIT_TIMEOUT = 0x00000102;
        const int STD_INPUT_HANDLE = -10;
        const int STD_OUTPUT_HANDLE = -11;
        const int STD_ERROR_HANDLE = -12;
        const int TOKEN_QUERY = 0x0008;
        const int TokenIntegrityLevel = 25;

        [StructLayout(LayoutKind.Sequential)]
        private struct SECURITY_ATTRIBUTES
        {
            public int Length;
            public IntPtr Descriptor;
            [MarshalAs(UnmanagedType.Bool)]
            public bool InheritHandle;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct STARTUPINFO
        {
            public int Cb;
            public string Reserved;
            public string Desktop;
            public string Title;
            public int X;
            public int Y;
            public int XSize;
            public int YSize;
            public int XCountChars;
            public int YCountChars;
            public int FillAttribute;
            public uint Flags;
            public short ShowWindow;
            public short Reserved2;
            public IntPtr Reserved2Pointer;
            public IntPtr StdInput;
            public IntPtr StdOutput;
            public IntPtr StdError;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct PROCESS_INFORMATION
        {
            public IntPtr Process;
            public IntPtr Thread;
            public int ProcessId;
            public int ThreadId;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct IO_COUNTERS
        {
            public ulong ReadOperationCount;
            public ulong WriteOperationCount;
            public ulong OtherOperationCount;
            public ulong ReadTransferCount;
            public ulong WriteTransferCount;
            public ulong OtherTransferCount;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct JOBOBJECT_BASIC_LIMIT_INFORMATION
        {
            public long PerProcessUserTimeLimit;
            public long PerJobUserTimeLimit;
            public uint LimitFlags;
            public UIntPtr MinimumWorkingSetSize;
            public UIntPtr MaximumWorkingSetSize;
            public uint ActiveProcessLimit;
            public UIntPtr Affinity;
            public uint PriorityClass;
            public uint SchedulingClass;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct JOBOBJECT_EXTENDED_LIMIT_INFORMATION
        {
            public JOBOBJECT_BASIC_LIMIT_INFORMATION BasicLimitInformation;
            public IO_COUNTERS IoInfo;
            public UIntPtr ProcessMemoryLimit;
            public UIntPtr JobMemoryLimit;
            public UIntPtr PeakProcessMemoryUsed;
            public UIntPtr PeakJobMemoryUsed;
        }

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern IntPtr CreateJobObject(IntPtr attributes, string name);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool SetInformationJobObject(IntPtr job, int infoClass, IntPtr info, uint length);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool TerminateJobObject(IntPtr job, uint exitCode);

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
        private static extern bool CreateProcess(
            string applicationName,
            string commandLine,
            IntPtr processAttributes,
            IntPtr threadAttributes,
            bool inheritHandles,
            uint creationFlags,
            IntPtr environment,
            string currentDirectory,
            ref STARTUPINFO startupInfo,
            out PROCESS_INFORMATION processInformation);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern uint ResumeThread(IntPtr thread);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern uint WaitForSingleObject(IntPtr handle, uint milliseconds);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool GetExitCodeProcess(IntPtr process, out uint exitCode);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool CloseHandle(IntPtr handle);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr GetStdHandle(int which);

        [DllImport("kernel32.dll")]
        private static extern IntPtr GetCurrentProcess();

        [DllImport("advapi32.dll", SetLastError = true)]
        private static extern bool OpenProcessToken(IntPtr process, uint access, out IntPtr token);

        [DllImport("advapi32.dll", SetLastError = true)]
        private static extern bool GetTokenInformation(IntPtr token, int infoClass, IntPtr info, int length, out int returned);

        // ---- AppContainer：内核级的读隔离与网络边界 ----
        private const int ERROR_ALREADY_EXISTS = 183;
        private const int PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES = 0x00080009;
        private const int EXTENDED_STARTUPINFO_PRESENT = 0x00080000;

        [StructLayout(LayoutKind.Sequential)]
        private struct STARTUPINFOEX
        {
            public STARTUPINFO StartupInfo;
            public IntPtr AttributeList;
        }

        [StructLayout(LayoutKind.Sequential)]
        private struct SECURITY_CAPABILITIES
        {
            public IntPtr AppContainerSid;
            public IntPtr Capabilities;
            public int CapabilityCount;
            public int Reserved;
        }

        /// <summary>能力数组的元素：SID + 属性（SE_GROUP_ENABLED）。</summary>
        [StructLayout(LayoutKind.Sequential)]
        private struct SID_AND_ATTRIBUTES
        {
            public IntPtr Sid;
            public uint Attributes;
        }

        [DllImport("userenv.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern int CreateAppContainerProfile(
            string name,
            string displayName,
            string description,
            IntPtr capabilities,
            int capabilityCount,
            out IntPtr sid);

        [DllImport("userenv.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern int DeriveAppContainerSidFromAppContainerName(string name, out IntPtr sid);

        [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool ConvertStringSidToSid(string stringSid, out IntPtr sid);

        [DllImport("api-ms-win-securitybase-l1-1-0.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool DeriveCapabilitySidsFromName(
            string capabilityName,
            out IntPtr sidAndAttributes,
            out uint sidAndAttributesCount,
            out IntPtr capabilitySids,
            out uint capabilitySidCount);

        [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        private static extern bool ConvertSidToStringSid(IntPtr sid, out IntPtr text);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags, ref IntPtr size);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern bool UpdateProcThreadAttribute(
            IntPtr list,
            int flags,
            IntPtr attribute,
            IntPtr value,
            IntPtr size,
            IntPtr previous,
            IntPtr returnSize);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern void DeleteProcThreadAttributeList(IntPtr list);

        [DllImport("kernel32.dll", SetLastError = true)]
        private static extern IntPtr LocalFree(IntPtr handle);

        /// <summary>AppContainer 的能力 SID（internetClient = S-1-5-1001，允许出网）。</summary>
        private const string INTERNET_CLIENT_CAPABILITY = "S-1-5-1001";

        private static int Main(string[] args)
        {
            try
            {
                return Run(args);
            }
            catch (Exception error)
            {
                Console.Error.WriteLine("TiSandbox: " + error.Message);
                return 2;
            }
        }

        private static int Run(string[] args)
        {
            string cwd = null;
            int timeout = 0;
            int maxProcesses = 0;
            long maxMemory = 0;
            bool printIntegrity = false;
            var overrides = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
            var command = new List<string>();
            // AppContainer 档：profile 名（空表示不用容器）。
            string appContainer = null;
            // AppContainer 默认没有网络能力；用户选择保持联网，所以默认授 internetClient。
            bool network = true;
            // 不继承宿主句柄（AppContainer 与句柄继承可能冲突，先做成可切换的开关）。
            bool noInherit = false;

            for (int index = 0; index < args.Length; index += 1)
            {
                string argument = args[index];
                if (argument == "--")
                {
                    while (index + 1 < args.Length)
                    {
                        index += 1;
                        command.Add(args[index]);
                    }
                    break;
                }
                if (argument == "--cwd") { cwd = Next(args, ref index); continue; }
                if (argument == "--timeout") { timeout = int.Parse(Next(args, ref index)); continue; }
                if (argument == "--max-processes") { maxProcesses = int.Parse(Next(args, ref index)); continue; }
                if (argument == "--max-memory") { maxMemory = long.Parse(Next(args, ref index)); continue; }
                if (argument == "--print-integrity") { printIntegrity = true; continue; }
                if (argument == "--appcontainer") { appContainer = Next(args, ref index); continue; }
                if (argument == "--appcontainer-sid")
                {
                    string profile = Next(args, ref index);
                    Console.WriteLine(AppContainerSid(profile));
                    return 0;
                }
                if (argument == "--no-network") { network = false; continue; }
                if (argument == "--no-inherit") { noInherit = true; continue; }
                if (argument == "--env")
                {
                    string pair = Next(args, ref index);
                    int split = pair.IndexOf('=');
                    overrides[split < 0 ? pair : pair.Substring(0, split)] = split < 0 ? "" : pair.Substring(split + 1);
                    continue;
                }
                Console.Error.WriteLine("TiSandbox: 未知参数 " + argument);
                return 2;
            }

            if (command.Count == 0)
            {
                Console.Error.WriteLine("TiSandbox: 缺少要执行的命令");
                return 2;
            }

            if (printIntegrity)
            {
                Console.Error.WriteLine("launcher-integrity=" + Integrity());
            }

            IntPtr job = CreateJobObject(IntPtr.Zero, null);
            if (job == IntPtr.Zero)
            {
                Console.Error.WriteLine("TiSandbox: 创建 Job Object 失败（错误 " + Marshal.GetLastWin32Error() + "）");
                return 2;
            }

            var limits = new JOBOBJECT_EXTENDED_LIMIT_INFORMATION();
            limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            if (maxProcesses > 0)
            {
                limits.BasicLimitInformation.LimitFlags |= JOB_OBJECT_LIMIT_ACTIVE_PROCESS;
                limits.BasicLimitInformation.ActiveProcessLimit = (uint)maxProcesses;
            }
            if (maxMemory > 0)
            {
                limits.BasicLimitInformation.LimitFlags |= JOB_OBJECT_LIMIT_JOB_MEMORY;
                limits.JobMemoryLimit = (UIntPtr)(ulong)maxMemory;
            }
            int limitSize = Marshal.SizeOf(typeof(JOBOBJECT_EXTENDED_LIMIT_INFORMATION));
            IntPtr limitBuffer = Marshal.AllocHGlobal(limitSize);
            try
            {
                Marshal.StructureToPtr(limits, limitBuffer, false);
                if (!SetInformationJobObject(job, JobObjectExtendedLimitInformation, limitBuffer, (uint)limitSize))
                {
                    Console.Error.WriteLine("TiSandbox: 设置 Job Object 限额失败（错误 " + Marshal.GetLastWin32Error() + "）");
                    return 2;
                }
            }
            finally
            {
                Marshal.FreeHGlobal(limitBuffer);
            }

            var startup = new STARTUPINFO();
            startup.Cb = Marshal.SizeOf(typeof(STARTUPINFO));
            startup.Flags = STARTF_USESTDHANDLES;
            startup.StdInput = GetStdHandle(STD_INPUT_HANDLE);
            startup.StdOutput = GetStdHandle(STD_OUTPUT_HANDLE);
            startup.StdError = GetStdHandle(STD_ERROR_HANDLE);

            IntPtr environmentBlock = BuildEnvironmentBlock(overrides);
            IntPtr commandLine = IntPtr.Zero;
            PROCESS_INFORMATION process;
            try
            {
                commandLine = Marshal.StringToHGlobalUni(CommandLine(command));
                string application = command[0];
                bool started = appContainer != null
                    ? CreateAppContainerProcess(
                        application,
                        Marshal.PtrToStringUni(commandLine),
                        environmentBlock,
                        cwd,
                        appContainer,
                        network,
                        noInherit,
                        ref startup,
                        out process)
                    : CreateProcess(
                        application,
                        Marshal.PtrToStringUni(commandLine),
                        IntPtr.Zero,
                        IntPtr.Zero,
                        true,
                        CREATE_SUSPENDED | CREATE_UNICODE_ENVIRONMENT,
                        environmentBlock,
                        cwd,
                        ref startup,
                        out process);
                if (!started)
                {
                    Console.Error.WriteLine("TiSandbox: 启动 " + application + " 失败（错误 " + Marshal.GetLastWin32Error() + "）");
                    return 2;
                }
            }
            finally
            {
                if (commandLine != IntPtr.Zero) Marshal.FreeHGlobal(commandLine);
                Marshal.FreeHGlobal(environmentBlock);
            }

            if (!AssignProcessToJobObject(job, process.Process))
            {
                // 已经在别的 Job Object 里且系统不允许嵌套：进程树约束会退化成没有，
                // 但进程照常跑，不因此失败。
                Console.Error.WriteLine("TiSandbox: 加入 Job Object 失败（错误 " + Marshal.GetLastWin32Error() + "）");
            }
            ResumeThread(process.Thread);

            uint wait = timeout > 0 ? (uint)timeout * 1000 : INFINITE;
            uint result = WaitForSingleObject(process.Process, wait);
            int exitCode = 0;
            if (result == WAIT_TIMEOUT)
            {
                TerminateJobObject(job, 1);
                WaitForSingleObject(process.Process, 5000);
                exitCode = 124;
                Console.Error.WriteLine("TiSandbox: 命令超时（" + timeout + " 秒），已杀掉整棵进程树");
            }
            else
            {
                uint code;
                GetExitCodeProcess(process.Process, out code);
                exitCode = (int)code;
            }

            CloseHandle(process.Thread);
            CloseHandle(process.Process);
            // 关掉 job 句柄即触发 KILL_ON_JOB_CLOSE：残留的子孙进程一起消失。
            CloseHandle(job);
            return exitCode;
        }

        /// <summary>
        /// 确保 AppContainer profile 存在，返回它的 SID 字符串。
        ///
        /// profile 是按用户存的（%LOCALAPPDATA%\Packages 下），普通用户就能建。
        /// </summary>
        private static string AppContainerSid(string profile)
        {
            IntPtr sid;
            int code = DeriveAppContainerSidFromAppContainerName(profile, out sid);
            if (code != 0)
            {
                code = CreateAppContainerProfile(profile, "TI Agent 沙箱", "TI Agent 的内核沙箱", IntPtr.Zero, 0, out sid);
                if (code != 0 && code != ERROR_ALREADY_EXISTS)
                    throw new InvalidOperationException("创建 AppContainer profile 失败（" + code + "）");
            }
            return SidText(sid);
        }

        /// <summary>SID 指针转字符串。</summary>
        private static string SidText(IntPtr sid)
        {
            IntPtr text;
            if (!ConvertSidToStringSid(sid, out text)) return "";
            string value = Marshal.PtrToStringUni(text);
            LocalFree(text);
            return value ?? "";
        }

        /// <summary>
        /// 以 AppContainer 身份启动子进程。
        ///
        /// AppContainer 是内核级的：进程拿不到别的用户 SID，默认读不到用户目录与其它项目；
        /// 只有被显式授权的目录（用 Package SID 加 ACE）才读得到。网络默认没有能力，
        /// 这里按用户的选择授 internetClient。
        /// </summary>
        private static bool CreateAppContainerProcess(
            string application,
            string commandLine,
            IntPtr environment,
            string cwd,
            string profile,
            bool network,
            bool noInherit,
            ref STARTUPINFO startup,
            out PROCESS_INFORMATION process)
        {
            process = new PROCESS_INFORMATION();
            IntPtr sid;
            int code = DeriveAppContainerSidFromAppContainerName(profile, out sid);
            if (code != 0)
            {
                code = CreateAppContainerProfile(profile, "TI Agent 沙箱", "TI Agent 的内核沙箱", IntPtr.Zero, 0, out sid);
                if (code != 0 && code != ERROR_ALREADY_EXISTS) return false;
            }

            IntPtr capabilityArray = IntPtr.Zero;
            IntPtr capabilitySid = IntPtr.Zero;
            int capabilityCount = 0;
            if (network && ConvertStringSidToSid(INTERNET_CLIENT_CAPABILITY, out capabilitySid))
            {
                // 能力要传「SID + SE_GROUP_ENABLED」的数组，不是裸 SID。
                capabilityArray = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(SID_AND_ATTRIBUTES)));
                var entry = new SID_AND_ATTRIBUTES { Sid = capabilitySid, Attributes = 0x00000001 };
                Marshal.StructureToPtr(entry, capabilityArray, false);
                capabilityCount = 1;
            }

            IntPtr size = IntPtr.Zero;
            InitializeProcThreadAttributeList(IntPtr.Zero, 1, 0, ref size);
            IntPtr attributeList = Marshal.AllocHGlobal(size);
            try
            {
                if (!InitializeProcThreadAttributeList(attributeList, 1, 0, ref size))
                {
                    Console.Error.WriteLine("TiSandbox: 初始化属性列表失败（错误 " + Marshal.GetLastWin32Error() + "）");
                    return false;
                }
                var security = new SECURITY_CAPABILITIES();
                security.AppContainerSid = sid;
                security.Capabilities = capabilityArray;
                security.CapabilityCount = capabilityCount;
                int capabilitySize = Marshal.SizeOf(typeof(SECURITY_CAPABILITIES));
                IntPtr value = Marshal.AllocHGlobal(capabilitySize);
                try
                {
                    Marshal.StructureToPtr(security, value, false);
                    if (!UpdateProcThreadAttribute(
                        attributeList,
                        0,
                        (IntPtr)PROC_THREAD_ATTRIBUTE_SECURITY_CAPABILITIES,
                        value,
                        (IntPtr)capabilitySize,
                        IntPtr.Zero,
                        IntPtr.Zero))
                    {
                        Console.Error.WriteLine("TiSandbox: 写安全能力属性失败（错误 " + Marshal.GetLastWin32Error() + "）");
                        return false;
                    }
                }
                finally
                {
                    Marshal.FreeHGlobal(value);
                }

                var startupEx = new STARTUPINFOEX();
                startupEx.StartupInfo = startup;
                // 内核按 EXTENDED_STARTUPINFO_PRESENT 从同一块内存里读属性列表，
                // 所以这里把 STARTUPINFOEX 的起始地址当 STARTUPINFO 传过去。
                startupEx.StartupInfo.Cb = Marshal.SizeOf(typeof(STARTUPINFOEX));
                startupEx.AttributeList = attributeList;
                bool created = CreateProcess(
                    null,
                    commandLine,
                    IntPtr.Zero,
                    IntPtr.Zero,
                    !noInherit,
                    CREATE_SUSPENDED | CREATE_UNICODE_ENVIRONMENT | EXTENDED_STARTUPINFO_PRESENT,
                    environment,
                    cwd,
                    ref startupEx.StartupInfo,
                    out process);
                if (!created)
                    Console.Error.WriteLine("TiSandbox: AppContainer 创建进程失败（错误 " + Marshal.GetLastWin32Error() + "）");
                return created;
            }
            finally
            {
                DeleteProcThreadAttributeList(attributeList);
                Marshal.FreeHGlobal(attributeList);
                if (capabilityArray != IntPtr.Zero) Marshal.FreeHGlobal(capabilityArray);
                if (capabilitySid != IntPtr.Zero) LocalFree(capabilitySid);
            }
        }

        private static string Next(string[] args, ref int index)
        {
            index += 1;
            if (index >= args.Length)
            {
                throw new ArgumentException("参数缺少取值");
            }
            return args[index];
        }

        private static string CommandLine(List<string> command)
        {
            StringBuilder line = new StringBuilder();
            line.Append('"').Append(command[0]).Append('"');
            for (int index = 1; index < command.Count; index += 1)
            {
                line.Append(' ').Append(Quote(command[index]));
            }
            return line.ToString();
        }

        private static string Quote(string value)
        {
            if (value.Length > 0 && value.IndexOfAny(new char[] { ' ', '\t', '"' }) < 0)
            {
                return value;
            }
            return "\"" + value.Replace("\\", "\\\\").Replace("\"", "\\\"") + "\"";
        }

        private static IntPtr BuildEnvironmentBlock(Dictionary<string, string> overrides)
        {
            StringBuilder block = new StringBuilder();
            foreach (DictionaryEntry entry in Environment.GetEnvironmentVariables())
            {
                string key = (string)entry.Key;
                if (overrides.ContainsKey(key)) continue;
                block.Append(key).Append('=').Append((string)entry.Value).Append('\0');
            }
            foreach (KeyValuePair<string, string> pair in overrides)
            {
                block.Append(pair.Key).Append('=').Append(pair.Value).Append('\0');
            }
            block.Append('\0');
            return Marshal.StringToHGlobalUni(block.ToString());
        }

        private static string Integrity()
        {
            IntPtr token;
            if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, out token)) return "unknown";
            int size = 0;
            GetTokenInformation(token, TokenIntegrityLevel, IntPtr.Zero, 0, out size);
            if (size <= 0)
            {
                CloseHandle(token);
                return "unknown";
            }
            IntPtr buffer = Marshal.AllocHGlobal(size);
            try
            {
                int returned;
                if (!GetTokenInformation(token, TokenIntegrityLevel, buffer, size, out returned))
                {
                    return "unknown";
                }
                IntPtr sid = Marshal.ReadIntPtr(buffer);
                byte[] raw = new byte[12];
                for (int index = 0; index < raw.Length; index += 1) raw[index] = Marshal.ReadByte(sid, index);
                if (raw[0] == 0x01 && raw[1] == 0x01 && raw[7] == 0x10)
                {
                    return "S-1-16-" + BitConverter.ToUInt32(raw, 8);
                }
                return "unknown";
            }
            finally
            {
                Marshal.FreeHGlobal(buffer);
                CloseHandle(token);
            }
        }
    }
}

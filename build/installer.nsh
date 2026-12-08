# TI Agent 安装向导：保留「显示细节」，展开后是一份真实的安装日志。
#
# electron-builder 进入安装段第一件事是 `SetDetailsPrint none`（见其 installSection.nsh），
# 之后所有 DetailPrint 都不进列表，「显示细节」就只能是空白框。借它自己在段首调用的
# CHECK_APP_RUNNING 钩子把输出重新打开，才能留下关闭旧版本、解压、建快捷方式这几段。
# 钩子替换掉 CHECK_APP_RUNNING 的默认分支，所以这里照原样重跑那两步检查，不改变关闭 TI Agent 的行为
# （两个路径变量由 CHECK_APP_RUNNING 自己声明并已赋值）；钩子已定义后它不再包含 getProcessInfo.nsh、
# 不再声明 pid，这一并补齐。
#
# 日志只写列表，状态行保持那一句：进度条已经给了主要反馈，不必让状态文字跟着每一步换。
!include "getProcessInfo.nsh"
!include "LogicLib.nsh"
!include "nsDialogs.nsh"
Var pid
# 卸载器编译不包含安装选项页，声明这两个变量会触发 NSIS warning 6001；CI 把警告视为错误。
!ifndef BUILD_UNINSTALLER
Var TiAgentAutoStartCheckbox
Var TiAgentAutoStart
Var TiAgentDesktopShortcutCheckbox
Var TiAgentDesktopShortcut
Var TiAgentTaskbarPinCheckbox
Var TiAgentTaskbarPin
Var TiAgentShortcutKinds
Var TiAgentExecResult
!endif

!macro customCheckAppRunning
  SetDetailsPrint listonly
  DetailPrint "开始安装 TI Agent，目标目录：$INSTDIR"
  !insertmacro IS_POWERSHELL_AVAILABLE
  !insertmacro _CHECK_APP_RUNNING
!macroend

!macro customHeader
  ShowInstDetails hide
!macroend

!macro customPageAfterChangeDir
  Page custom TiAgentOptionsPageCreate TiAgentOptionsPageLeave

  !define MUI_PAGE_CUSTOMFUNCTION_SHOW TiAgentInstallDetails
  Function TiAgentInstallDetails
    SetDetailsPrint textonly
    DetailPrint "开始安装 TI Agent，目标目录：$INSTDIR"
  FunctionEnd

  Function TiAgentOptionsPageCreate
    !insertmacro MUI_HEADER_TEXT "安装选项" "选择 TI Agent 安装后的启动行为与快捷方式。"
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}
    ${NSD_CreateCheckbox} 0 0 100% 12u "开机时启动 TI Agent（启动到托盘）"
    Pop $TiAgentAutoStartCheckbox
    ${NSD_CreateCheckbox} 0 14u 100% 12u "创建桌面快捷方式"
    Pop $TiAgentDesktopShortcutCheckbox
    ${NSD_CreateCheckbox} 0 28u 100% 12u "固定到任务栏"
    Pop $TiAgentTaskbarPinCheckbox
    ; 开机自启按注册表里的既有值预选：升级时不把用户原来的勾去掉。
    ReadRegStr $0 HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "net.tiagent.desktop"
    ${If} $0 == ""
      ${NSD_SetState} $TiAgentAutoStartCheckbox ${BST_UNCHECKED}
    ${Else}
      ${NSD_SetState} $TiAgentAutoStartCheckbox ${BST_CHECKED}
    ${EndIf}
    ; 两个快捷方式默认都勾上：桌面快捷方式沿用旧默认，任务栏固定是新增项。
    ; 用户不想就手动取消——这里不去探测机器上的既有状态，免得规则越写越绕。
    ${NSD_SetState} $TiAgentDesktopShortcutCheckbox ${BST_CHECKED}
    ${NSD_SetState} $TiAgentTaskbarPinCheckbox ${BST_CHECKED}
    nsDialogs::Show
  FunctionEnd

  Function TiAgentOptionsPageLeave
    ${NSD_GetState} $TiAgentAutoStartCheckbox $0
    ${If} $0 == ${BST_CHECKED}
      StrCpy $TiAgentAutoStart "1"
    ${Else}
      StrCpy $TiAgentAutoStart "0"
    ${EndIf}
    ${NSD_GetState} $TiAgentDesktopShortcutCheckbox $0
    ${If} $0 == ${BST_CHECKED}
      StrCpy $TiAgentDesktopShortcut "1"
    ${Else}
      StrCpy $TiAgentDesktopShortcut "0"
    ${EndIf}
    ${NSD_GetState} $TiAgentTaskbarPinCheckbox $0
    ${If} $0 == ${BST_CHECKED}
      StrCpy $TiAgentTaskbarPin "1"
    ${Else}
      StrCpy $TiAgentTaskbarPin "0"
    ${EndIf}
  FunctionEnd
!macroend

!macro customFiles_x64
  DetailPrint "应用文件已解压到：$INSTDIR"
!macroend

!macro customInstall
  # 「用 TI Agent 打开」：只登记 OpenWithProgids —— 出现在「打开方式」列表里，但不抢任何默认程序。
  # 写 HKCU 而不是 HKLM：安装是 perMachine=false，卸载时也只需清当前用户这一份。
  WriteRegStr HKCU "Software\Classes\TI-Agent.Document" "" "TI Agent 文档"
  WriteRegStr HKCU "Software\Classes\TI-Agent.Document\DefaultIcon" "" '"$INSTDIR\TI Agent.exe",0'
  WriteRegStr HKCU "Software\Classes\TI-Agent.Document\shell\open\command" "" '"$INSTDIR\TI Agent.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\Applications\TI Agent.exe\shell\open\command" "" '"$INSTDIR\TI Agent.exe" "%1"'
  WriteRegStr HKCU "Software\Classes\.md\OpenWithProgids" "TI-Agent.Document" ""
  WriteRegStr HKCU "Software\Classes\.txt\OpenWithProgids" "TI-Agent.Document" ""
  WriteRegStr HKCU "Software\Classes\.json\OpenWithProgids" "TI-Agent.Document" ""
  WriteRegStr HKCU "Software\Classes\.csv\OpenWithProgids" "TI-Agent.Document" ""
  WriteRegStr HKCU "Software\Classes\.log\OpenWithProgids" "TI-Agent.Document" ""
  WriteRegStr HKCU "Software\Classes\.pdf\OpenWithProgids" "TI-Agent.Document" ""
  WriteRegStr HKCU "Software\Classes\.docx\OpenWithProgids" "TI-Agent.Document" ""
  WriteRegStr HKCU "Software\Classes\.xlsx\OpenWithProgids" "TI-Agent.Document" ""
  WriteRegStr HKCU "Software\Classes\.png\OpenWithProgids" "TI-Agent.Document" ""
  WriteRegStr HKCU "Software\Classes\.jpg\OpenWithProgids" "TI-Agent.Document" ""
  WriteRegStr HKCU "Software\Classes\.jpeg\OpenWithProgids" "TI-Agent.Document" ""
  WriteRegStr HKCU "Software\Classes\.webp\OpenWithProgids" "TI-Agent.Document" ""
  # 静默安装不会显示选项页，此时变量为空：保留原有启动项，不能把升级当成取消勾选。
  ${If} $TiAgentAutoStart == "1"
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "net.tiagent.desktop" '"$INSTDIR\TI Agent.exe" --hidden'
  ${ElseIf} $TiAgentAutoStart == "0"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "net.tiagent.desktop"
  ${EndIf}
  # 桌面快捷方式与任务栏固定同样没有选项页时按默认处理：与图形界面里的默认一致。
  ${If} $TiAgentDesktopShortcut == ""
    StrCpy $TiAgentDesktopShortcut "1"
  ${EndIf}
  ${If} $TiAgentTaskbarPin == ""
    StrCpy $TiAgentTaskbarPin "1"
  ${EndIf}
  # 快捷方式交给应用自己写：只有 Electron 的 shell.writeShortcutLink 能带上
  # AppUserModelID，NSIS 的 CreateShortCut 写不了——没有这个字段，任务栏上会出现
  # 「固定的一个」和「运行的一个」两个条目而不是归并成一个。
  # 开始菜单那一份总要重写：它是系统「固定到任务栏」认人的凭据（带应用身份）。
  StrCpy $TiAgentShortcutKinds "startmenu"
  ${If} $TiAgentDesktopShortcut == "1"
    StrCpy $TiAgentShortcutKinds "$TiAgentShortcutKinds,desktop"
  ${EndIf}
  ${If} $TiAgentTaskbarPin == "1"
    StrCpy $TiAgentShortcutKinds "$TiAgentShortcutKinds,taskbar"
  ${EndIf}
  ExecWait '"$INSTDIR\TI Agent.exe" --install-shortcuts=$TiAgentShortcutKinds' $TiAgentExecResult
  ${If} $TiAgentExecResult == 0
    DetailPrint "已创建快捷方式：$TiAgentShortcutKinds"
  ${Else}
    DetailPrint "快捷方式创建失败（退出码 $TiAgentExecResult）"
  ${EndIf}
  DetailPrint "应用文件和快捷方式安装完成。请完成向导以启动 TI Agent。"
!macroend

!macro customUnInstall
  # 摘掉「打开方式」登记：留着指向已删除程序的项，用户点它会看到系统报错。
  DeleteRegValue HKCU "Software\Classes\.md\OpenWithProgids" "TI-Agent.Document"
  DeleteRegValue HKCU "Software\Classes\.txt\OpenWithProgids" "TI-Agent.Document"
  DeleteRegValue HKCU "Software\Classes\.json\OpenWithProgids" "TI-Agent.Document"
  DeleteRegValue HKCU "Software\Classes\.csv\OpenWithProgids" "TI-Agent.Document"
  DeleteRegValue HKCU "Software\Classes\.log\OpenWithProgids" "TI-Agent.Document"
  DeleteRegValue HKCU "Software\Classes\.pdf\OpenWithProgids" "TI-Agent.Document"
  DeleteRegValue HKCU "Software\Classes\.docx\OpenWithProgids" "TI-Agent.Document"
  DeleteRegValue HKCU "Software\Classes\.xlsx\OpenWithProgids" "TI-Agent.Document"
  DeleteRegValue HKCU "Software\Classes\.png\OpenWithProgids" "TI-Agent.Document"
  DeleteRegValue HKCU "Software\Classes\.jpg\OpenWithProgids" "TI-Agent.Document"
  DeleteRegValue HKCU "Software\Classes\.jpeg\OpenWithProgids" "TI-Agent.Document"
  DeleteRegValue HKCU "Software\Classes\.webp\OpenWithProgids" "TI-Agent.Document"
  DeleteRegKey HKCU "Software\Classes\TI-Agent.Document"
  DeleteRegKey HKCU "Software\Classes\Applications\TI Agent.exe"
  # 卸载后打开下载页：卸载的人要么重装、要么找上一版，那个页面两者都给。
  # 静默卸载（/S）不弹浏览器：批量部署与自动化里那是噪音。
  ${IfNot} ${Silent}
    ExecShell "open" "https://tiagent.net"
  ${EndIf}
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "net.tiagent.desktop"
  # 上面两个快捷方式由安装选项创建，卸载时一并清掉。
  Delete "$DESKTOP\TI Agent.lnk"
  Delete "$APPDATA\Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar\TI Agent.lnk"
!macroend

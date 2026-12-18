Unicode true
!include "MUI2.nsh"
!include "x64.nsh"
!include "WinVer.nsh"
!include "FileFunc.nsh"
!include "LogicLib.nsh"

Name "见微 · Insight"
OutFile "${OUTPUT}"
InstallDir "$LOCALAPPDATA\Programs\Insight"
RequestExecutionLevel user
SetCompressor /SOLID zlib
ShowInstDetails nevershow
ShowUninstDetails nevershow
BrandingText "Insight  ${VERSION}"
VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "Insight"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "FileDescription" "见微 · Insight 安装程序"
VIAddVersionKey "FileVersion" "${VERSION}.0"
VIAddVersionKey "LegalCopyright" "Insight"
!define MUI_ICON "${APPICON}"
!define MUI_UNICON "${APPICON}"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\Insight.exe"
!define MUI_FINISHPAGE_RUN_TEXT "启动见微"
!define MUI_WELCOMEPAGE_TITLE "安装见微 · Insight"
!define MUI_WELCOMEPAGE_TEXT "在同一个窗口阅读文献、摘录笔记、向 GPT 提问。$\r$\n$\r$\n本程序将安装到当前用户的应用目录，无需管理员权限。重新安装前请先关闭正在运行的见微。$\r$\n$\r$\n个人资料和日志会保存在你的用户目录，卸载程序时仍会保留。"
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "SimpChinese"
!insertmacro MUI_LANGUAGE "English"

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_ICONSTOP|MB_OK "见微需要 64 位 Windows。"
    Abort
  ${EndIf}
  ${IfNot} ${AtLeastWin10}
    MessageBox MB_ICONSTOP|MB_OK "见微需要 Windows 10 或更新版本。"
    Abort
  ${EndIf}
  SetShellVarContext current
  SetRegView 64
  StrCpy $INSTDIR "$LOCALAPPDATA\Programs\Insight"
FunctionEnd
Section "Insight"
  SetOutPath "$INSTDIR"
  SetOverwrite on
  File /r "${APPDIR}/*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateShortcut "$DESKTOP\见微 Insight.lnk" "$INSTDIR\Insight.exe" "" "$INSTDIR\Insight.exe" 0
  CreateShortcut "$SMPROGRAMS\见微 Insight.lnk" "$INSTDIR\Insight.exe" "" "$INSTDIR\Insight.exe" 0
  !define UNKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\Insight"
  WriteRegStr HKCU "${UNKEY}" "DisplayName" "见微 · Insight"
  WriteRegStr HKCU "${UNKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNKEY}" "Publisher" "Insight"
  WriteRegStr HKCU "${UNKEY}" "DisplayIcon" "$INSTDIR\Insight.exe"
  WriteRegStr HKCU "${UNKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNKEY}" "UninstallString" '$\"$INSTDIR\Uninstall.exe$\"'
  WriteRegStr HKCU "${UNKEY}" "QuietUninstallString" '$\"$INSTDIR\Uninstall.exe$\" /S'
  WriteRegDWORD HKCU "${UNKEY}" "EstimatedSize" ${SIZE_KB}
  WriteRegDWORD HKCU "${UNKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNKEY}" "NoRepair" 1
  WriteRegStr HKCU "Software\Classes\Applications\Insight.exe" "FriendlyAppName" "见微 Insight"
  WriteRegStr HKCU "Software\Classes\Applications\Insight.exe\shell\open\command" "" '$\"$INSTDIR\Insight.exe$\" $\"%1$\"'
  WriteRegStr HKCU "Software\Classes\Applications\Insight.exe\SupportedTypes" ".pdf" ""
SectionEnd

Section "Uninstall"
  SetShellVarContext current
  SetRegView 64
  Delete "$DESKTOP\见微 Insight.lnk"
  Delete "$SMPROGRAMS\见微 Insight.lnk"
  DeleteRegKey HKCU "${UNKEY}"
  DeleteRegKey HKCU "Software\Classes\Applications\Insight.exe"
  !include "${FILELIST}"
  Delete "$INSTDIR\Uninstall.exe"
  RMDir "$INSTDIR"
SectionEnd

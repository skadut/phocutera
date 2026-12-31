; Added to the installer that MyGo makes. When Photocutera is already there, Setup says Update or Repair instead of Install and goes to the same folder.
!include "WordFunc.nsh"
!searchparse /file "${__FILEDIR__}\..\mygo.json" `"name": "` APP_NAME `"`
!searchparse /file "${__FILEDIR__}\..\mygo.json" `"identifier": "` APP_ID `"`
!searchparse /file "${__FILEDIR__}\..\mygo.json" `"version": "` APP_VERSION `"`
!define APP_KEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APP_ID}"

Var Have ; the version on this PC, empty on a first install
Var Title
Var Subtitle
Var Info
Var Button
Var Busy
Var Ready
; These replace the fixed texts of the pages. Each is filled in before the window opens.
LangString MUI_TEXT_DIRECTORY_TITLE ${LANG_ENGLISH} "$Title"
LangString MUI_TEXT_DIRECTORY_SUBTITLE ${LANG_ENGLISH} "$Subtitle"
LangString MUI_TEXT_INSTALLING_TITLE ${LANG_ENGLISH} "$Busy"
LangString MUI_TEXT_INSTALLING_SUBTITLE ${LANG_ENGLISH} "This takes a few seconds."
LangString MUI_TEXT_FINISH_INFO_TITLE ${LANG_ENGLISH} "$Ready"
LangString MUI_TEXT_FINISH_INFO_TEXT ${LANG_ENGLISH} "Version ${APP_VERSION} is installed.$\r$\n$\r$\nClick Finish to close Setup."
LangString APP_BUTTON ${LANG_ENGLISH} "$Button"
InstallButtonText "$(APP_BUTTON)"

!macro customInit
  StrCpy $Title "Choose Install Location"
  StrCpy $Subtitle "Choose the folder in which to install ${APP_NAME}."
  StrCpy $Button "&Install"
  StrCpy $Busy "Installing"
  StrCpy $Ready "${APP_NAME} is installed"
  ReadRegStr $Have HKCU "${APP_KEY}" "DisplayVersion"
  ${IfNot} ${FileExists} "$INSTDIR\Uninstall.exe"
    StrCpy $Have ""
  ${EndIf}
  ${If} $Have != ""
    ${VersionCompare} "${APP_VERSION}" "$Have" $0
    ${If} $0 == 1
      StrCpy $Title "Update ${APP_NAME}"
      StrCpy $Subtitle "From version $Have to ${APP_VERSION}."
      StrCpy $Info "Version $Have is on this PC. Click Update to replace it with ${APP_VERSION}."
      StrCpy $Button "&Update"
      StrCpy $Busy "Updating"
      StrCpy $Ready "${APP_NAME} is updated"
    ${ElseIf} $0 == 0
      StrCpy $Title "Repair ${APP_NAME}"
      StrCpy $Subtitle "Version $Have is already on this PC."
      StrCpy $Info "You have this version already. Click Repair to put its files back if something is missing or broken."
      StrCpy $Button "&Repair"
      StrCpy $Busy "Repairing"
      StrCpy $Ready "${APP_NAME} is repaired"
    ${Else}
      StrCpy $Title "Go back to an older version"
      StrCpy $Subtitle "Version $Have on this PC is newer than ${APP_VERSION}."
      StrCpy $Info "Click Replace to go back from $Have to ${APP_VERSION}. Projects saved with the newer version may not open the same way."
      StrCpy $Button "&Replace"
      StrCpy $Busy "Replacing"
    ${EndIf}
    StrCpy $Info "$Info$\r$\n$\r$\nYour projects, presets and downloaded AI models stay."
  ${EndIf}
!macroend

; Runs when the folder page opens. An update has no folder to choose, so the text says what happens and the folder controls go away.
Function .onVerifyInstDir
  ${If} $Have != ""
    FindWindow $R0 "#32770" "" $HWNDPARENT
    GetDlgItem $R1 $R0 1006
    SendMessage $R1 ${WM_SETTEXT} 0 "STR:$Info"
    ${For} $R2 1019 1020
      GetDlgItem $R1 $R0 $R2
      ShowWindow $R1 ${SW_HIDE}
    ${Next}
    GetDlgItem $R1 $R0 1001
    ShowWindow $R1 ${SW_HIDE}
  ${EndIf}
FunctionEnd

; Runs at the end of the install: writes the size that Windows lists with the installed app.
!macro customInstall
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  WriteRegDWORD HKCU "${APP_KEY}" "EstimatedSize" $0
!macroend

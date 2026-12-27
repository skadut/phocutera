; Runs at the end of the install: writes the size that Windows lists with the installed app. The key ends in the identifier from mygo.json.
!macro customInstall
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\com.photocutera.app" "EstimatedSize" $0
!macroend

; Extra ways to start WardrobeV, added by the NSIS installer:
; - a Start menu shortcut named "WV", so typing "wv" in Windows Search finds the app;
; - an App Paths entry, so Win+R -> "wv" runs it.

!define WV_APP_PATH "Software\Microsoft\Windows\CurrentVersion\App Paths\wv.exe"

!macro NSIS_HOOK_POSTINSTALL
  CreateShortcut "$SMPROGRAMS\WV.lnk" "$INSTDIR\${MAINBINARYNAME}.exe" "" "$INSTDIR\${MAINBINARYNAME}.exe" 0 SW_SHOWNORMAL "" "${PRODUCTNAME}"
  ; Same taskbar group as the main shortcut.
  !insertmacro SetLnkAppUserModelId "$SMPROGRAMS\WV.lnk"
  WriteRegStr SHCTX "${WV_APP_PATH}" "" "$INSTDIR\${MAINBINARYNAME}.exe"
  WriteRegStr SHCTX "${WV_APP_PATH}" "Path" "$INSTDIR"
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ; An update uninstalls the old version first: keep the shortcut then.
  ${If} $UpdateMode <> 1
    Delete "$SMPROGRAMS\WV.lnk"
    DeleteRegKey SHCTX "${WV_APP_PATH}"
  ${EndIf}
!macroend

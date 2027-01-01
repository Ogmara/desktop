; The uninstaller offers to delete the application data. That folder holds the wallets,
; which the option does not say, so ask again. "No" is preselected. A silent uninstall gets here
; only with an explicit /DELETEAPPDATA.
!macro NSIS_HOOK_PREUNINSTALL
  ${If} $DeleteAppDataCheckboxState = 1
  ${AndIf} $UpdateMode <> 1
    MessageBox MB_YESNO|MB_ICONEXCLAMATION|MB_DEFBUTTON2 \
      "This also deletes every Ogmara wallet on this computer. Without an exported private key the wallets and their funds are lost for good.$\r$\n$\r$\nDelete the wallets?" \
      /SD IDYES IDYES +2
    StrCpy $DeleteAppDataCheckboxState 0
  ${EndIf}
!macroend

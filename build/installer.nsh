; T008-R3: tell users where their data stays before and after uninstall.
; This only changes the uninstaller pages; data deletion semantics are unchanged.
!macro customUnWelcomePage
  !define MUI_WELCOMEPAGE_TITLE "卸载个人律师工作台"
  !define MUI_WELCOMEPAGE_TEXT "本向导将移除个人律师工作台的程序文件，不会删除您的用户数据。$\r$\n$\r$\n默认用户数据目录：$\r$\n$APPDATA\$\r$\npersonal-lawyer-workbench$\r$\n$\r$\n如您使用过自定义工作区，以实际工作区路径为准。卸载后重新安装可继续使用原数据。"
  !insertmacro MUI_UNPAGE_WELCOME
!macroend

!macro customUninstallPage
  !define MUI_FINISHPAGE_TITLE "个人律师工作台 已卸载"
  !define MUI_FINISHPAGE_TEXT "程序文件已移除。$\r$\n$\r$\n用户数据仍保留在：$\r$\n$APPDATA\$\r$\npersonal-lawyer-workbench$\r$\n$\r$\n如使用自定义工作区，以实际工作区路径为准。"
!macroend

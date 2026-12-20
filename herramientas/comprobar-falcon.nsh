; El actualizador de 1.7 puede seguir cerrando sus procesos al iniciar NSIS.
; Consulta local, sin iniciar PowerShell, WMI o intérpretes de comandos.
; electron-builder inserta este macro tanto al instalar como al desinstalar.
!macro customCheckAppRunning
  Push $R8
  Push $R9
  falcon_retry:
    StrCpy $R9 16
  falcon_check:
    ${nsProcess::FindProcess} "${APP_EXECUTABLE_FILENAME}" $R8
    ${nsProcess::Unload}
    ; nsProcess devuelve 603 si no encuentra el proceso y 0 si sigue abierto.
    StrCmp $R8 603 falcon_ready
    StrCmp $R8 0 falcon_wait
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "No se pudo comprobar si Falcon está abierto (código $R8). Cierra Falcon y vuelve a intentarlo." /SD IDCANCEL IDRETRY falcon_retry
    Goto falcon_cancel
  falcon_wait:
    Sleep 250
    IntOp $R9 $R9 - 1
    IntCmp $R9 0 falcon_busy falcon_busy falcon_check
  falcon_busy:
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "Falcon Engine sigue abierto. Guarda tus cambios y cierra todas las ventanas de Falcon antes de volver a intentarlo." /SD IDCANCEL IDRETRY falcon_retry
  falcon_cancel:
    SetErrorLevel 1602
    Quit
  falcon_ready:
    Pop $R9
    Pop $R8
!macroend

!define SUGRID_SERVICE_HOST "$INSTDIR\service-host\sugrid-inventory-service.exe"
!define SUGRID_UPDATER "$INSTDIR\updater\sugrid-inventory-updater.exe"
; The per-machine template uses SetShellVarContext all before any install page.
!define SUGRID_UPDATER_DATA "$APPDATA\SUGRID\Inventory\updater"

Var InventoryBeforeInstall
Var UpdaterBeforeInstall
Var ServiceRecoveryArmed

; Read SCM directly because the installed 0.2.1 updater stops inventory too.
; Only ERROR_SERVICE_DOES_NOT_EXIST is a clean first install.
Function ReadSugridServiceState
  Pop $0
  StrCpy $7 "unavailable"
  System::Call 'advapi32::OpenSCManagerW(p 0, p 0, i 1) p .r1'
  ${If} $1 P<> 0
    System::Call 'advapi32::OpenServiceW(p r1, w r0, i 4) p .r2 ?e'
    Pop $3
    ${If} $2 P<> 0
      ; SERVICE_STATUS consists of seven DWORDs. dwCurrentState is second.
      System::Alloc 28
      Pop $4
      ${If} $4 P<> 0
        System::Call 'advapi32::QueryServiceStatus(p r2, p r4) i .r5'
        ${If} $5 != 0
          System::Call '*$4(i .r5, i .r6)'
          ${If} $6 = 1
            StrCpy $7 "stopped"
          ${ElseIf} $6 = 4
            StrCpy $7 "running"
          ${ElseIf} $6 = 2
            StrCpy $7 "starting"
          ${EndIf}
        ${EndIf}
        System::Free $4
      ${EndIf}
      System::Call 'advapi32::CloseServiceHandle(p r2)'
    ${ElseIf} $3 = 1060
      StrCpy $7 "missing"
    ${EndIf}
    System::Call 'advapi32::CloseServiceHandle(p r1)'
  ${EndIf}
  Push $7
FunctionEnd

Function WaitForSugridUpdater
  StrCpy $8 120
  ${Do}
    Push "SUGRIDInventoryUpdater"
    Call ReadSugridServiceState
    Pop $9
    ${If} $9 != "starting"
      ${ExitDo}
    ${EndIf}
    Sleep 250
    IntOp $8 $8 - 1
  ${LoopWhile} $8 > 0
  Push $9
FunctionEnd

; Also covers extraction errors between the two installer hooks. Never start
; a service twice or race an inventory transaction that needs its own recovery.
Function RecoverSugridServices
  ${If} $ServiceRecoveryArmed != 1
    Return
  ${EndIf}
  StrCpy $ServiceRecoveryArmed 0
  IfFileExists "${SUGRID_UPDATER_DATA}\active-transaction.json" recovery_pending 0
  ${If} $UpdaterBeforeInstall == "running"
    Call WaitForSugridUpdater
    Pop $9
    ${If} $9 == "stopped"
      nsExec::ExecToStack '"${SUGRID_UPDATER}" start-service'
      Pop $2
      Pop $3
      DetailPrint "Updater service recovery exit $2: $3"
      Call WaitForSugridUpdater
      Pop $9
    ${EndIf}
    ${If} $9 != "running"
      Goto recovery_failed
    ${EndIf}
  ${EndIf}
  ${If} $InventoryBeforeInstall == "running"
    IfFileExists "${SUGRID_UPDATER_DATA}\active-transaction.json" recovery_pending 0
    Push "SUGRIDInventory"
    Call ReadSugridServiceState
    Pop $9
    ${If} $9 == "stopped"
      nsExec::ExecToStack '"${SUGRID_SERVICE_HOST}" start'
      Pop $2
      Pop $3
      DetailPrint "Inventory service recovery exit $2: $3"
      ${If} $2 != 0
        Goto recovery_failed
      ${EndIf}
    ${ElseIf} $9 != "running"
      Goto recovery_failed
    ${EndIf}
  ${EndIf}
  Return
  recovery_pending:
    DetailPrint "Inventory transaction recovery is pending. Manual service restart was skipped."
    Return
  recovery_failed:
    DetailPrint "Could not restore the previous service state. Check the SUGRID service logs."
    MessageBox MB_ICONSTOP|MB_OK "Could not restore the previous service state. Check the SUGRID service logs." /SD IDOK
FunctionEnd

Function .onInstFailed
  Call RecoverSugridServices
FunctionEnd

; Restore service availability before waiting for the operator to dismiss a dialog.
Function AbortSugridInstall
  Pop $R9
  DetailPrint "$R9"
  Call RecoverSugridServices
  MessageBox MB_ICONSTOP|MB_OK "$R9" /SD IDOK
  SetErrorLevel 1
  Abort
FunctionEnd

!macro NSIS_HOOK_PREINSTALL
  Push "SUGRIDInventory"
  Call ReadSugridServiceState
  Pop $InventoryBeforeInstall
  Push "SUGRIDInventoryUpdater"
  Call ReadSugridServiceState
  Pop $UpdaterBeforeInstall
  ${If} $InventoryBeforeInstall == "unavailable"
  ${OrIf} $InventoryBeforeInstall == "starting"
  ${OrIf} $UpdaterBeforeInstall == "unavailable"
  ${OrIf} $UpdaterBeforeInstall == "starting"
    Push "Cannot verify a stable SUGRID service state. Retry after any service transition finishes."
    Call AbortSugridInstall
  ${EndIf}
  IfFileExists "${SUGRID_UPDATER_DATA}\active-transaction.json" 0 nsis_no_transaction
    Push "Finish inventory update or recovery before changing the manager."
    Call AbortSugridInstall
  nsis_no_transaction:
  ${If} $UpdaterBeforeInstall == "running"
    IfFileExists "${SUGRID_UPDATER}" nsis_stop_updater 0
      Push "The running updater was not found in this installation directory."
      Call AbortSugridInstall
  ${EndIf}
  nsis_stop_updater:
  StrCpy $ServiceRecoveryArmed 1
  IfFileExists "${SUGRID_UPDATER}" 0 nsis_preinstall_done
    nsExec::ExecToStack '"${SUGRID_UPDATER}" stop-service'
    Pop $0
    Pop $1
    ${If} $0 != 0
      Push "The SUGRID updater could not be stopped ($0). Existing files were preserved."
      Call AbortSugridInstall
    ${EndIf}
  nsis_preinstall_done:
!macroend

!macro NSIS_HOOK_POSTINSTALL
  ; Existing operator SIDs are retained across manager upgrades.
  IfFileExists "${SUGRID_UPDATER_DATA}\operators.json" 0 nsis_new_operator
    nsExec::ExecToStack '"${SUGRID_UPDATER}" install-service'
    Pop $0
    Pop $1
    Goto nsis_operator_done
  nsis_new_operator:
    nsExec::ExecToStack '"${SUGRID_UPDATER}" install-service "$OperatorAccount"'
    Pop $0
    Pop $1
  nsis_operator_done:
  ${If} $0 != 0
    ${If} $1 == ""
      StrCpy $1 "The updater returned no diagnostic text. Check Windows service permissions and the installer details."
    ${EndIf}
    DetailPrint "Updater installation failed (exit $0): $1"
    Push "The SUGRID updater could not be installed (exit $0):$\r$\n$1$\r$\nInventory data was preserved."
    Call AbortSugridInstall
  ${EndIf}
  Call WaitForSugridUpdater
  Pop $9
  ${If} $9 != "running"
    Push "The SUGRID updater did not reach the running state ($9)."
    Call AbortSugridInstall
  ${EndIf}
  nsExec::ExecToStack '"${SUGRID_SERVICE_HOST}" install-host $InventoryBeforeInstall'
  Pop $0
  Pop $1
  ${If} $0 != 0
    Push "The SUGRID inventory service host could not be installed ($0). Check the service host diagnostic."
    Call AbortSugridInstall
  ${EndIf}
  StrCpy $ServiceRecoveryArmed 0
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  IfFileExists "${SUGRID_UPDATER}" nsis_updater_exists 0
    MessageBox MB_ICONSTOP|MB_OK "The SUGRID updater executable is missing. Repair the manager installation before uninstalling it."
    Abort
  nsis_updater_exists:
  IfFileExists "${SUGRID_SERVICE_HOST}" nsis_host_exists 0
    MessageBox MB_ICONSTOP|MB_OK "The SUGRID service host executable is missing. Repair the manager installation before uninstalling it."
    Abort
  nsis_host_exists:
  ExecWait '"${SUGRID_UPDATER}" stop-service' $0
  ${If} $0 != 0
    MessageBox MB_ICONSTOP|MB_OK "The SUGRID updater is busy or could not be stopped ($0). Uninstall was stopped."
    Abort
  ${EndIf}
  ExecWait '"${SUGRID_SERVICE_HOST}" uninstall' $0
  ${If} $0 != 0
    MessageBox MB_ICONSTOP|MB_OK "The SUGRID inventory service could not be removed ($0). Uninstall was stopped."
    Abort
  ${EndIf}
  ExecWait '"${SUGRID_UPDATER}" uninstall-service' $0
  ${If} $0 != 0
    MessageBox MB_ICONSTOP|MB_OK "The SUGRID updater could not be removed ($0). Uninstall was stopped."
    Abort
  ${EndIf}
!macroend

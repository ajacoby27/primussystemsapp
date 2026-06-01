' Primus launcher — runs Electron with no visible console window.
' Calls node_modules\electron\dist\electron.exe directly (a Windows GUI
' subsystem app, so no console is ever created). The previous version went
' through `cmd /c npm start`, which spawned npm.cmd -> electron.cmd ->
' electron.exe and leaked a visible cmd window from the npm intermediate.
Option Explicit

Dim shell, fso, scriptDir, electronExe, cmdLine
Set shell = CreateObject("WScript.Shell")
Set fso   = CreateObject("Scripting.FileSystemObject")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = scriptDir

electronExe = scriptDir & "\node_modules\electron\dist\electron.exe"
If Not fso.FileExists(electronExe) Then
    MsgBox "Electron is not installed yet." & vbCrLf & vbCrLf & _
           "Expected: " & electronExe & vbCrLf & vbCrLf & _
           "Open a terminal in the Primus folder and run:" & vbCrLf & _
           "    npm install", _
           vbCritical, "Primus launcher"
    WScript.Quit 1
End If

' First arg to Electron is the app directory (where main.cjs / package.json
' live). Wrap both the exe and the dir in quotes to survive spaces in the
' path. SW_HIDE / no-wait, so nothing waits on the launcher.
cmdLine = """" & electronExe & """ """ & scriptDir & """"
shell.Run cmdLine, 0, False

' Primus launcher — runs `npm start` without showing a console window.
' Drop this file (or a shortcut to it) on your desktop and double-click to
' open Primus. The Electron window appears the same as before; the cmd
' shell that runs npm is created hidden.
Option Explicit

Dim shell, fso, scriptDir
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

' Resolve the directory this .vbs lives in so the launcher works regardless
' of where it is placed.
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = scriptDir

' 0 = SW_HIDE (run hidden), False = don't wait for the process to finish.
shell.Run "cmd /c npm start", 0, False

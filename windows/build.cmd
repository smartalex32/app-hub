@echo off
rem Makes AppHub.exe with the compiler that comes with Windows. Optional: the address of your hub, so it does not ask.
setlocal
cd /d "%~dp0"
set HUB=
if not "%~1"=="" set HUB=/resource:hub.txt,hub
if not "%~1"=="" (echo %~1)>hub.txt
"%WINDIR%\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /optimize /out:AppHub.exe %HUB% /win32icon:widget.ico /win32manifest:widget.manifest /r:System.Net.Http.dll /r:System.Web.Extensions.dll /r:Microsoft.VisualBasic.dll widget.cs

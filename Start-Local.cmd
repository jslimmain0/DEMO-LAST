@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
pushd "%~dp0" || exit /b 1
title FlowLink - Local
if not defined LOCALAPPDATA goto failed
set "CACHE=%LOCALAPPDATA%\FlowLink-Source-Lab\tools"
set "NODE_DIR=node-v24.24.0-win-x64"
set "JDK_DIR=jdk-21.0.13.1+2"

call :checkNode
if not errorlevel 1 goto java
if exist "%CACHE%\%NODE_DIR%\node.exe" goto useNode
set "SOURCE=https://nodejs.org/dist/v24.24.0/node-v24.24.0-win-x64.zip"
set "DIGEST=97cde0e6f2bfc44422cdb37ea507ca06f257b8bd70852ee532d44684e46561fc"
call :download "%NODE_DIR%" "Node.js 24"
if errorlevel 1 goto failed
:useNode
set "PATH=%CACHE%\%NODE_DIR%;%PATH%"
call :checkNode
if errorlevel 1 goto failed

:java
node.exe scripts\local\start.mjs --check-runtime >nul 2>&1
if not errorlevel 1 goto launch
if not defined JAVA_HOME goto needJava
set "JAVA_HOME="
node.exe scripts\local\start.mjs --check-runtime >nul 2>&1
if not errorlevel 1 goto launch
:needJava
rem Prefer a path that the Windows Java launcher can use in any system locale.
for /f "delims=" %%J in ('node.exe scripts\local\start.mjs --jdk-cache') do set "CACHE=%%J"
if exist "%CACHE%\%JDK_DIR%\bin\javac.exe" goto useJava
set "SOURCE=https://github.com/adoptium/temurin21-binaries/releases/download/jdk-21.0.13.1%%2B2/OpenJDK21U-jdk_x64_windows_hotspot_21.0.13.1_2.zip"
set "DIGEST=bbebea1469996b276683c9299c227b294f85c847039c82633218186a4ad4fbf2"
call :download "%JDK_DIR%" "Temurin JDK 21"
if errorlevel 1 goto failed
:useJava
set "JAVA_HOME=%CACHE%\%JDK_DIR%"

:launch
if defined JAVA_HOME set "PATH=%JAVA_HOME%\bin;%PATH%"
node.exe scripts\local\start.mjs %*
if errorlevel 1 goto failed
popd
exit /b 0

:checkNode
where.exe npm.cmd >nul 2>&1 || exit /b 1
node.exe -e "process.exit(Number(process.versions.node.split('.')[0]) >= 24 ? 0 : 1)" >nul 2>&1
exit /b %errorlevel%

:download
if /I not "%PROCESSOR_ARCHITECTURE%"=="AMD64" if /I not "%PROCESSOR_ARCHITEW6432%"=="AMD64" exit /b 1
echo %~2 설치가 필요합니다.
echo "%CACHE%"
echo %SOURCE%
choice /C YN /M "공식 배포 파일을 내려받을까요?"
if not "%errorlevel%"=="1" exit /b 1
set "PREPARE=%CACHE%\prepare-%RANDOM%-%RANDOM%"
mkdir "%PREPARE%" || exit /b 1
"%SystemRoot%\System32\curl.exe" --proto "=https" --proto-redir "=https" -fL --connect-timeout 20 --max-time 900 --retry 2 "%SOURCE%" -o "%PREPARE%\package.zip" || goto badFile
"%SystemRoot%\System32\certutil.exe" -hashfile "%PREPARE%\package.zip" SHA256 | findstr /I /X /L /C:"%DIGEST%" >nul || goto badFile
"%SystemRoot%\System32\tar.exe" -xf "%PREPARE%\package.zip" -C "%PREPARE%" || goto badFile
if exist "%CACHE%\%~1" goto badFile
move "%PREPARE%\%~1" "%CACHE%\%~1" >nul || goto badFile
rmdir /s /q "%PREPARE%"
exit /b 0

:badFile
echo 다운로드, SHA-256 검증 또는 압축 해제 실패
rmdir /s /q "%PREPARE%"
exit /b 1

:failed
echo FlowLink를 시작할 수 없습니다. README.md에서 실행 조건과 포트를 확인하세요.
popd
pause
exit /b 1

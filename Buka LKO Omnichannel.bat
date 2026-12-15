@echo off
chcp 65001 >nul
title LKO Omnichannel Server
cd /d "%~dp0"

where node >nul 2>&1
if errorlevel 1 (
  echo [ERROR] Node.js tidak ditemukan. Pastikan Node.js sudah terpasang.
  pause
  exit /b 1
)

netstat -ano | findstr ":3000 " | findstr "LISTENING" >nul 2>&1
if not errorlevel 1 (
  echo Server LKO Omnichannel sudah berjalan. Membuka browser...
  start "" "http://localhost:3000"
  timeout /t 2 /nobreak >nul
  exit /b 0
)

if not exist "node_modules" (
  echo Menginstal dependency terlebih dahulu...
  call npm.cmd install
  if errorlevel 1 (
    echo [ERROR] Gagal menjalankan npm install.
    pause
    exit /b 1
  )
)

echo Menjalankan LKO Omnichannel Server di http://localhost:3000 ...
echo Jangan tutup jendela ini selama aplikasi digunakan (tekan Ctrl+C untuk berhenti).
echo.

start "" /b cmd /c "timeout /t 2 /nobreak >nul & start http://localhost:3000"
node --no-warnings server.js

if errorlevel 1 (
  echo.
  echo [INFO] Server berhenti dengan error.
  pause
)

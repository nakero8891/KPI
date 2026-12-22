@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo ====================================================================
echo   HE THONG THEO DOI NHIEM VU - SO NOI VU TINH SON LA (Phien ban 1.1)
echo ====================================================================
echo Dang kiem tra va dong may chu cu tren cong 3005 (neu co)...
for /f "tokens=5" %%a in ('netstat -aon ^| findstr ":3005 " ^| findstr "LISTENING"') do (
  taskkill /F /PID %%a >nul 2>&1
)
timeout /t 1 /nobreak >nul
echo Dang khoi dong may chu moi tren cong 3005...
echo Mo trinh duyet tai dia chi: localhost:3005
node server.js
pause

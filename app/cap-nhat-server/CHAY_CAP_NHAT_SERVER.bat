@echo off
chcp 65001 >nul
echo === CAP NHAT QUYEN VPS PHAN HOI TRUC TIEP CHO TOAN BO DON VI ===
node "%~dp0cap_nhat_server_vps_phan_hoi.js" "D:\KPI v2\app\server.js"
if errorlevel 1 (
  echo.
  echo Cap nhat that bai! Vui long kiem tra lai duong dan D:\KPI v2\app\server.js
  pause
  exit /b 1
)
echo.
echo Dang kiem tra cu phap va chay bo test he thong...
node --check "D:\KPI v2\app\server.js"
node "D:\KPI v2\app\tests\run_tests.js"
echo.
echo === HOAN TAT! Hay chay lai D:\KPI v2\app\start.bat de ap dung ===
pause

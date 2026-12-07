@echo off
chcp 65001 > nul
REM 대시보드 로컬 서버 실행 (이 창을 닫으면 서버도 꺼집니다)
cd /d "%~dp0"
python server.py
pause

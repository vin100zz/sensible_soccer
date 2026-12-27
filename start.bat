@echo off
rem Lance Sensible Opus en local et ouvre le jeu dans le navigateur.
cd /d "%~dp0sensible-opus"

where npm >nul 2>nul || (
  echo Node.js est introuvable. Installez-le depuis https://nodejs.org puis relancez start.bat.
  pause
  exit /b 1
)

if not exist node_modules (
  echo Premier lancement : installation des dependances...
  call npm install || goto :erreur
)

call npm run dev -- --open || goto :erreur
exit /b 0

:erreur
echo.
echo Le lancement a echoue. Le port 5173 est peut-etre deja utilise par une autre fenetre du jeu.
pause
exit /b 1

@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo =====================================
echo       L2Balancer - Gerar programa
echo =====================================
where node >nul 2>nul || (echo Node.js nao encontrado. Instale a versao LTS em https://nodejs.org/ & pause & exit /b 1)
where npm >nul 2>nul || (echo npm nao encontrado. Reinstale Node.js LTS. & pause & exit /b 1)
node --version
npm --version
if not exist node_modules (
  echo Instalando dependencias do projeto...
  call npm install --no-audit
  if errorlevel 1 (echo Falha ao instalar dependencias. Verifique internet/proxy e tente novamente. & pause & exit /b 1)
)
echo.
echo Gerando instalador NSIS e aplicativo portatil para Windows...
call npm run dist
if errorlevel 1 (echo Falha ao gerar o aplicativo. Consulte as mensagens acima. & pause & exit /b 1)
echo.
echo Concluido! Arquivos gerados na pasta dist.
pause

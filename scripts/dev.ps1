# Starts the full local stack using the portable toolchain in .tools/
# (PostgreSQL+PostGIS on :5433, FastAPI on :8000, Vite on :5173).
$root = Split-Path $PSScriptRoot -Parent

# 1. database
$pg = Join-Path $root ".tools\pgsql\bin\pg_ctl.exe"
$pgdata = Join-Path $root ".tools\pgdata"
& $pg -D $pgdata status | Out-Null
if ($LASTEXITCODE -ne 0) {
    & $pg -D $pgdata -l (Join-Path $pgdata "server.log") -o "-p 5433" start
}

# 2. backend API
Start-Process -WorkingDirectory (Join-Path $root "backend") `
    -FilePath (Join-Path $root "backend\.venv\Scripts\python.exe") `
    -ArgumentList "-m", "uvicorn", "app.main:app", "--port", "8000"

# 3. frontend dev server
$env:Path = (Join-Path $root ".tools\node") + ";" + $env:Path
Start-Process -WorkingDirectory (Join-Path $root "frontend") `
    -FilePath "cmd.exe" -ArgumentList "/c", "npm run dev"

Write-Host "Stack starting: http://localhost:5173 (UI), http://localhost:8000/docs (API)"

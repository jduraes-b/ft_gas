Write-Host "Starting Docker containers (rebuilding backend if changed)..."
docker compose up -d --build

Write-Host "Starting Angular dev server..."
Set-Location frontend
npx ng serve --port 4200

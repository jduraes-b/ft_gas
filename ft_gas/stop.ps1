Write-Host "Stopping Angular dev server (port 4200)..."
npx kill-port 4200 2>$null

Write-Host "Stopping Docker containers..."
docker compose down

Write-Host "All stopped."

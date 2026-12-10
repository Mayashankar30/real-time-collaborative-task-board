$ErrorActionPreference = 'Stop'
$envFile = Join-Path $PSScriptRoot '.env'
if (-not (Test-Path $envFile)) {
  throw 'Copy load-tests\.env.example to load-tests\.env and configure it first.'
}

$allowedNames = @(
  'MONGODB_URI',
  'LOAD_TEST_DB_NAME',
  'LOAD_TEST_RUN_ID',
  'LOAD_TEST_CONFIRM_ISOLATED',
  'LOAD_TEST_PASSWORD',
  'NODE_ENV',
  'JWT_SECRET',
  'PORT',
  'CORS_ORIGIN',
  'CLIENT_URL',
  'LOAD_TEST_API_URL',
  'LOAD_TEST_ORIGIN',
  'LOAD_TEST_PROFILE'
)

foreach ($line in Get-Content $envFile) {
  if ($line -match '^\s*#' -or $line -notmatch '^\s*([A-Z_]+)\s*=(.*)$') {
    continue
  }
  $name = $Matches[1]
  if ($allowedNames -notcontains $name) {
    throw "Unsupported load-test environment variable name: $name"
  }
  $value = $Matches[2].Trim()
  if ($value.Length -ge 2 -and
      (($value.StartsWith('"') -and $value.EndsWith('"')) -or
       ($value.StartsWith("'") -and $value.EndsWith("'")))) {
    $value = $value.Substring(1, $value.Length - 2)
  }
  [Environment]::SetEnvironmentVariable($name, $value, 'Process')
}

Write-Output 'Load-test environment loaded; secret values were not displayed.'

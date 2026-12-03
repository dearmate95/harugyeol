$ErrorActionPreference = 'Stop'
$server = Join-Path $PSScriptRoot 'ai_server.py'
$pythonPath = $null
$pythonArgs = @()

# Prefer the bundled interpreter, including after a Codex runtime update.
if (Get-Command Get-AppxPackage -ErrorAction SilentlyContinue) {
    $packages = Get-AppxPackage -Name 'OpenAI.CodexPrimaryRuntime*' -ErrorAction SilentlyContinue |
        Sort-Object Version -Descending
    foreach ($package in $packages) {
        $candidate = Join-Path $package.InstallLocation 'dependencies\python\python.exe'
        if (Test-Path -LiteralPath $candidate -PathType Leaf) {
            $pythonPath = $candidate
            break
        }
    }
}

if (-not $pythonPath) {
    foreach ($exe in @('py.exe', 'python.exe', 'python3.exe')) {
        $commands = Get-Command $exe -CommandType Application -All -ErrorAction SilentlyContinue
        foreach ($command in $commands) {
            if ($command.Source -like '*\Microsoft\WindowsApps\python*.exe') { continue }
            $candidateArgs = @()
            if ($exe -eq 'py.exe') { $candidateArgs = @('-3') }
            & $command.Source @candidateArgs -I -c 'import sys; sys.exit(sys.version_info < (3, 9))' 2>$null
            if ($LASTEXITCODE -eq 0) {
                $pythonPath = $command.Source
                $pythonArgs = $candidateArgs
                break
            }
        }
        if ($pythonPath) { break }
    }
}

if (-not $pythonPath) {
    Write-Host 'Python 3.9 or newer (or the Codex desktop runtime) is required.'
    exit 1
}

& $pythonPath @pythonArgs -I -B $server
exit $LASTEXITCODE

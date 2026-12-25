<#
.SYNOPSIS
  Онлайн-резервное копирование и восстановление SQLite БД ENDURO.PULSE (Windows PowerShell 5.1+).
.EXAMPLE
  .\deploy\backup-sqlite.ps1 -DataDir .\deploy\data -BackupDir .\deploy\backups -NodeBin "D:\huy\node\node.exe"
.EXAMPLE
  .\deploy\backup-sqlite.ps1 -Restore ".\deploy\backups\20261224T100000Z" -DataDir .\deploy\data -NodeBin "D:\huy\node\node.exe"
#>
param(
  [string]$DataDir = ".\deploy\data",
  [string]$BackupDir = ".\deploy\backups",
  [string]$Restore = "",
  [int]$RetentionDays = 14,
  [string]$NodeBin = "node"
)

$ErrorActionPreference = "Stop"

function Test-SqliteIntegrity {
  param(
    [Parameter(Mandatory = $true)][string]$DbPath
  )

  $script = @'
const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync(process.env.EP_SQLITE_CHK, { readOnly: true });
try {
  const row = db.prepare("PRAGMA integrity_check").get();
  if (!row || row.integrity_check !== "ok") {
    throw new Error("integrity_check failed: " + JSON.stringify(row));
  }
} finally {
  db.close();
}
'@

  $prevChk = $env:EP_SQLITE_CHK
  try {
    $env:EP_SQLITE_CHK = $DbPath
    $script | & $NodeBin -
  } finally {
    $env:EP_SQLITE_CHK = $prevChk
  }
  if ($LASTEXITCODE -ne 0) {
    throw "Integrity check failed for $DbPath"
  }
}

function Invoke-SqliteBackupToTemp {
  param(
    [Parameter(Mandatory = $true)][string]$SourcePath,
    [Parameter(Mandatory = $true)][string]$TempPath
  )

  if (Test-Path -LiteralPath $TempPath) { Remove-Item -LiteralPath $TempPath -Force }

  $script = @'
const { DatabaseSync, backup } = require("node:sqlite");
const src = process.env.EP_SQLITE_SRC;
const dst = process.env.EP_SQLITE_DST;
(async () => {
  const db = new DatabaseSync(src);
  try {
    db.exec("PRAGMA busy_timeout = 5000;");
    await backup(db, dst);
  } finally {
    db.close();
  }
  const verify = new DatabaseSync(dst, { readOnly: true });
  try {
    const row = verify.prepare("PRAGMA integrity_check").get();
    if (!row || row.integrity_check !== "ok") {
      throw new Error("integrity_check failed: " + JSON.stringify(row));
    }
  } finally {
    verify.close();
  }
})().catch((err) => {
  console.error(err && err.message ? err.message : err);
  process.exit(1);
});
'@

  $prevSrc = $env:EP_SQLITE_SRC
  $prevDst = $env:EP_SQLITE_DST
  try {
    $env:EP_SQLITE_SRC = $SourcePath
    $env:EP_SQLITE_DST = $TempPath
    $script | & $NodeBin -
  } finally {
    $env:EP_SQLITE_SRC = $prevSrc
    $env:EP_SQLITE_DST = $prevDst
  }
  if ($LASTEXITCODE -ne 0) {
    if (Test-Path -LiteralPath $TempPath) { Remove-Item -LiteralPath $TempPath -Force }
    throw "Online backup failed for $SourcePath"
  }
}

function Invoke-SqliteOnlineBackup {
  param(
    [Parameter(Mandatory = $true)][string]$SourcePath,
    [Parameter(Mandatory = $true)][string]$DestPath
  )

  $tmpPath = "$DestPath.tmp"
  Invoke-SqliteBackupToTemp -SourcePath $SourcePath -TempPath $tmpPath
  Move-Item -LiteralPath $tmpPath -Destination $DestPath -Force
}

function Restore-OneDatabase {
  param(
    [Parameter(Mandatory = $true)][string]$SourceFile,
    [Parameter(Mandatory = $true)][string]$TargetFile
  )

  if (-not (Test-Path -LiteralPath $SourceFile -PathType Leaf)) {
    Write-Host "[backup-sqlite] Пропуск: $SourceFile не найден"
    return
  }

  # Сначала проверяем целостность исходного бэкапа до любых изменений рабочей базы.
  Test-SqliteIntegrity -DbPath $SourceFile

  $targetParent = Split-Path -Parent $TargetFile
  if ($targetParent -and -not (Test-Path -LiteralPath $targetParent)) {
    New-Item -ItemType Directory -Path $targetParent -Force | Out-Null
  }

  if (Test-Path -LiteralPath $TargetFile -PathType Leaf) {
    $preStamp = (Get-Date).ToUniversalTime().ToString("yyyyMMddTHHmmssZ")
    $preDir = Join-Path $BackupDir "pre-restore-$preStamp"
    New-Item -ItemType Directory -Path $preDir -Force | Out-Null
    $preCopy = Join-Path $preDir (Split-Path -Leaf $TargetFile)
    Invoke-SqliteOnlineBackup -SourcePath $TargetFile -DestPath $preCopy
    Write-Host "[backup-sqlite] Текущая база сохранена в $preCopy"
  }

  # Сначала собираем и проверяем временный файл, и только затем убираем старые WAL/SHM и заменяем БД.
  $tmpPath = "$TargetFile.tmp"
  Invoke-SqliteBackupToTemp -SourcePath $SourceFile -TempPath $tmpPath

  foreach ($suffix in @("-wal", "-shm")) {
    $sidecar = "$TargetFile$suffix"
    if (Test-Path -LiteralPath $sidecar) { Remove-Item -LiteralPath $sidecar -Force }
  }

  Move-Item -LiteralPath $tmpPath -Destination $TargetFile -Force
  Test-SqliteIntegrity -DbPath $TargetFile
  Write-Host "[backup-sqlite] Восстановлено: $SourceFile -> $TargetFile (integrity_check=ok)"
}

if ($Restore) {
  if (-not (Test-Path -LiteralPath $Restore)) {
    throw "Путь восстановления не найден: $Restore"
  }
  if (Test-Path -LiteralPath $Restore -PathType Container) {
    foreach ($name in @("riders.sqlite", "cover-history.sqlite")) {
      Restore-OneDatabase -SourceFile (Join-Path $Restore $name) -TargetFile (Join-Path $DataDir $name)
    }
  } else {
    $leaf = Split-Path -Leaf $Restore
    if ($leaf -notin @("riders.sqlite", "cover-history.sqlite")) {
      throw "Ожидался файл riders.sqlite или cover-history.sqlite, получен: $leaf"
    }
    Restore-OneDatabase -SourceFile $Restore -TargetFile (Join-Path $DataDir $leaf)
  }
  exit 0
}

$stamp = (Get-Date).ToUniversalTime().ToString("yyyyMMddTHHmmssZ")
$destDir = Join-Path $BackupDir $stamp
if (Test-Path -LiteralPath $destDir) {
  Start-Sleep -Seconds 1
  $stamp = (Get-Date).ToUniversalTime().ToString("yyyyMMddTHHmmssZ")
  $destDir = Join-Path $BackupDir $stamp
}
New-Item -ItemType Directory -Path $destDir -Force | Out-Null

$count = 0
foreach ($name in @("riders.sqlite", "cover-history.sqlite")) {
  $src = Join-Path $DataDir $name
  if (Test-Path -LiteralPath $src -PathType Leaf) {
    $dst = Join-Path $destDir $name
    Invoke-SqliteOnlineBackup -SourcePath $src -DestPath $dst
    Write-Host "[backup-sqlite] OK: $dst"
    $count += 1
  }
}

if ($count -eq 0) {
  Remove-Item -LiteralPath $destDir -Force -ErrorAction SilentlyContinue
  throw "В $DataDir не найдено файлов riders.sqlite / cover-history.sqlite"
}

if ($RetentionDays -gt 0 -and (Test-Path -LiteralPath $BackupDir)) {
  $cutoff = (Get-Date).AddDays(-$RetentionDays)
  Get-ChildItem -LiteralPath $BackupDir -Directory | Where-Object {
    $_.Name -match '^20\d{6}T\d{6}Z$' -and $_.LastWriteTime -lt $cutoff
  } | Remove-Item -Recurse -Force
}

Write-Host "[backup-sqlite] Завершено успешно: $destDir (файлов: $count)"

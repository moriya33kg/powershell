# =============================================
# Excelファイル マクロ検出スクリプト
# 対象: .xls / .xlsm
# =============================================

# 検索対象フォルダ（適宜変更してください）
$targetFolder = "G:\"

# 出力先テキストファイル
$outputFile = "C:\Users\Administrator\Desktop\excel_macro_list.txt"

# =============================================
# 除外フォルダ名リスト（フォルダ名で指定）
# =============================================
$excludeFolders = @(
    "archive",
    "backup",
    "temp"
)

# 出力ディレクトリが存在しない場合は作成
$outputDir = Split-Path $outputFile
if (-not (Test-Path $outputDir)) {
    New-Item -ItemType Directory -Path $outputDir | Out-Null
}

# =============================================
# マクロ検出関数（.xls のみ対象）
# =============================================
function Test-HasMacro {
    param (
        [string]$FilePath
    )

    try {
        $bytes = [System.IO.File]::ReadAllBytes($FilePath)

        # .xls はCFB形式 → VBAシグネチャバイト列を検索
        # "VBA" のバイト列: 0x56 0x42 0x41
        $vbaSignature = [byte[]](0x56, 0x42, 0x41)

        for ($i = 0; $i -le $bytes.Length - $vbaSignature.Length; $i++) {
            if ($bytes[$i] -eq $vbaSignature[0] -and
                $bytes[$i + 1] -eq $vbaSignature[1] -and
                $bytes[$i + 2] -eq $vbaSignature[2]) {
                return $true
            }
        }
        return $false
    }
    catch {
        return $false
    }
}

# =============================================
# 除外フォルダを考慮した再帰検索関数
# =============================================
function Get-FilteredFiles {
    param (
        [string]$Path
    )

    # 現在のフォルダ直下のファイルを取得（.xls / .xlsm のみ）
    Get-ChildItem -Path $Path -File |
    Where-Object { $_.Extension -match "^\.xls[m]?$" }

    # サブフォルダを取得し、除外リストに含まれないものを再帰処理
    Get-ChildItem -Path $Path -Directory |
    Where-Object { $excludeFolders -notcontains $_.Name } |
    ForEach-Object { Get-FilteredFiles -Path $_.FullName }
}

# =============================================
# メイン処理
# =============================================

# ヘッダー行
$lines = @()
$lines += "ファイルパス`tファイル名`tマクロの有無"
$lines += ("-" * 80)

$fileCount = 0

# 除外フォルダを考慮してファイル取得
$files = Get-FilteredFiles -Path $targetFolder

foreach ($file in $files) {
    $ext = $file.Extension.ToLower()

    # .xlsm は無条件でTrue、.xls はバイナリチェック
    if ($ext -eq ".xlsm") {
        $hasMacro = $true
    }
    else {
        $hasMacro = Test-HasMacro -FilePath $file.FullName
    }

    $line = "{0}`t{1}`t{2}" -f $file.FullName, $file.Name, $hasMacro
    $lines += $line
    Write-Host $line

    $fileCount++
}

$lines += ("-" * 80)
$lines += "検出ファイル数: $fileCount 件"

# テキストファイルへ出力（UTF-8 BOM付き）
$lines | Out-File -FilePath $outputFile -Encoding utf8

Write-Host ""
Write-Host "出力完了: $outputFile" -ForegroundColor Green

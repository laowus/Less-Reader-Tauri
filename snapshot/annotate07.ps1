$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$src = 'd:\tauri\Less-Reader-Tauri\snapshot\07.jpg'
$zoom = 1.6
$listRows = 13
$colW = 460
$rowH = 34

$img = [System.Drawing.Image]::FromFile($src)
$sw = [int]$img.Width
$sh = [int]$img.Height

function Z([single]$v) { [single]($v * $zoom) }

$red = [System.Drawing.Color]::FromArgb(222, 26, 26)
$numFont = New-Object System.Drawing.Font -ArgumentList 'Microsoft YaHei', (Z 12), ([System.Drawing.FontStyle]::Bold)
$listFont = New-Object System.Drawing.Font -ArgumentList 'Microsoft YaHei', (Z 13), ([System.Drawing.FontStyle]::Regular)
$descFont = New-Object System.Drawing.Font -ArgumentList 'Microsoft YaHei', (Z 11.5), ([System.Drawing.FontStyle]::Regular)
$titleFont = New-Object System.Drawing.Font -ArgumentList 'Microsoft YaHei', (Z 15), ([System.Drawing.FontStyle]::Bold)
$badgeFill = New-Object System.Drawing.SolidBrush -ArgumentList $red
$white = [System.Drawing.Brushes]::White
$textBrush = New-Object System.Drawing.SolidBrush -ArgumentList ([System.Drawing.Color]::FromArgb(32, 38, 50))
$dimBrush = New-Object System.Drawing.SolidBrush -ArgumentList ([System.Drawing.Color]::FromArgb(118, 126, 140))
$lineW = [single](2.0 * $zoom)
$whitePen = New-Object System.Drawing.Pen -ArgumentList ([System.Drawing.Color]::White), ([single](3.0 * $zoom))
$redPen = New-Object System.Drawing.Pen -ArgumentList $red, $lineW

$imgW = [int]($sw * $zoom)
$imgH = [int]($sh * $zoom)
$listH = [int]((($listRows * $rowH) + 90) * $zoom)
$bw = [Math]::Max($imgW, [int]((($colW * 2) + 40) * $zoom))
$bh = $imgH + $listH
$bmp = New-Object System.Drawing.Bitmap -ArgumentList $bw, $bh
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
$g.Clear([System.Drawing.Color]::White)
$g.DrawImage($img, 0, 0, $imgW, $imgH)
$sepPen = New-Object System.Drawing.Pen -ArgumentList ([System.Drawing.Color]::FromArgb(226, 229, 235)), ([single](1.4 * $zoom))
$g.DrawLine($sepPen, 0, $imgH, $bw, $imgH)

function Ring([single]$x, [single]$y, [single]$cw, [single]$ch, [single]$rad) {
  $X = Z $x; $Y = Z $y; $CW = Z $cw; $CH = Z $ch
  $m = [single]($lineW / 2)
  $r = New-Object System.Drawing.RectangleF ([single]($X + $m)), ([single]($Y + $m)), ([single][Math]::Max(2, $CW - $lineW)), ([single][Math]::Max(2, $CH - $lineW))
  $d = [single]([Math]::Min([Math]::Min((Z $rad), $CW / 2), $CH / 2) * 2)
  $p = New-Object System.Drawing.Drawing2D.GraphicsPath
  $p.AddArc($r.X, $r.Y, $d, $d, 180, 90)
  $p.AddArc([single]($r.Right - $d), $r.Y, $d, $d, 270, 90)
  $p.AddArc([single]($r.Right - $d), [single]($r.Bottom - $d), $d, $d, 0, 90)
  $p.AddArc($r.X, [single]($r.Bottom - $d), $d, $d, 90, 90)
  $p.CloseFigure()
  $g.DrawPath($whitePen, $p)
  $g.DrawPath($redPen, $p)
  $p.Dispose()
}

function BadgePx([single]$cx, [single]$cy, [string]$t) {
  $r = [single](8.5 * $zoom)
  $g.FillEllipse($white, [single]($cx - $r - (1.4 * $zoom)), [single]($cy - $r - (1.4 * $zoom)), [single](($r * 2) + (2.8 * $zoom)), [single](($r * 2) + (2.8 * $zoom)))
  $g.FillEllipse($badgeFill, [single]($cx - $r), [single]($cy - $r), [single]($r * 2), [single]($r * 2))
  $sz = $g.MeasureString($t, $numFont)
  $g.DrawString($t, $numFont, $white, [single]($cx - $sz.Width / 2), [single]($cy - $sz.Height / 2 + (0.6 * $zoom)))
}

function Mark([string]$no, [single]$x, [single]$y, [single]$cw, [single]$ch, [single]$rad, [bool]$left) {
  Ring $x $y $cw $ch $rad
  if ($left) { $bx = [single]($x - 3) ; $by = [single]($y - 3) }
  else { $bx = [single]($x + $cw + 3); $by = [single]($y - 3) }
  BadgePx (Z $bx) (Z $by) $no
}

$ty = 124
Mark '1'  520 108 74 30 7 $true
Mark '2'  530 $ty 13 13 4 $false
Mark '3'  552 $ty 13 13 4 $false
Mark '4'  574 $ty 13 13 4 $false
Mark '5'  596 $ty 13 13 4 $false
Mark '6'  624 $ty 40 18 7 $false
Mark '7'  672 $ty 40 18 7 $false
Mark '8'  716 $ty 34 18 7 $false
Mark '9'  754 $ty 18 18 7 $false
Mark '10' 776 $ty 40 18 7 $false
Mark '11' 850 $ty 20 18 7 $false
Mark '12' 886 $ty 40 18 7 $false

Mark '13' 228 158 26 22 7 $false
Mark '14' 306 172 13 13 4 $true
Mark '15' 322 172 13 13 4 $true
Mark '16' 338 172 13 13 4 $true
Mark '17' 354 172 13 13 4 $true
Mark '18' 268 146 12 12 4 $false

Mark '19' 486 214 782 24 6 $true
Mark '20' 496 262 772 372 10 $true

Mark '21' 62 788 134 40 6 $true
Mark '22' 212 788 134 40 6 $true
Mark '23' 358 788 76 40 6 $true
Mark '24' 440 788 96 40 6 $true
Mark '25' 960 792 112 52 9 $true
Mark '26' 1084 792 96 52 9 $true

$entries = @(
  @('1', '正文撤销 / 重做', '与目录历史相互独立'),
  @('2', '加粗', 'B'),
  @('3', '斜体', 'I'),
  @('4', '下划线', 'U'),
  @('5', '删除线', 'S'),
  @('6', '段落样式', 'H1 / H2 / H3 / 正文'),
  @('7', '对齐方式', '左 / 居中 / 右'),
  @('8', '字号', '特小 → 超巨'),
  @('9', '文字颜色', '取色板'),
  @('10', '插入本地图片', '支持多选批量插入'),
  @('11', '删除图片', '删除光标处图片'),
  @('12', '源码切换', '源码 / 富文本视图'),
  @('13', '目录撤销 / 重做', '仅目录结构，不影响正文'),
  @('14', '提升层级 ⇤', '向左缩进一级'),
  @('15', '降低层级 ⇥', '向右缩进一级'),
  @('16', '新增同级章节 ＋', '在下方插入'),
  @('17', '删除本章 ✕', '移除当前章节'),
  @('18', '拖动把手 ⠿', '可跨多行平移排序'),
  @('19', '章节标题', '输入即同步左侧目录'),
  @('20', '正文编辑区', '富文本 contenteditable'),
  @('21', '导出格式', 'TXT / EPUB 等'),
  @('22', '包含书名 / 作者', '写入元信息'),
  @('23', '保留空行', '空行视为分段'),
  @('24', '行首前缀', '如全角空格缩进'),
  @('25', '保存', '覆盖原书文件（二次确认）'),
  @('26', '导出', '另存新文件，不改原书')
)

$listTop = $imgH
$g.DrawString('图例 LEGEND', $titleFont, $textBrush, (Z 22), [single]($listTop + (Z 16)))
$g.FillRectangle((New-Object System.Drawing.SolidBrush -ArgumentList ([System.Drawing.Color]::FromArgb(226, 229, 235))), (Z 22), [single]($listTop + (Z 40)), [single]($bw - (Z 44)), [single](1.4 * $zoom))

$listY0 = [single]($listTop + (Z 52))
for ($i = 0; $i -lt $entries.Count; $i++) {
  $col = [int][Math]::Floor($i / $listRows)
  $row = $i % $listRows
  $ex = [single](Z (22 + $col * $colW))
  $ey = [single]($listY0 + (Z ($row * $rowH)))
  $e = $entries[$i]
  $r = [single](8.5 * $zoom)
  $cy = [single]($ey + (Z ($rowH / 2)))
  $g.FillEllipse($badgeFill, [single]($ex + $r), [single]($cy - $r), [single]($r * 2), [single]($r * 2))
  $sz = $g.MeasureString($e[0], $numFont)
  $g.DrawString($e[0], $numFont, $white, [single]($ex + $r * 2 - $sz.Width / 2), [single]($cy - $sz.Height / 2 + (0.6 * $zoom)))
  $tx = [single]($ex + $r * 2 + (7 * $zoom))
  $g.DrawString($e[1], $listFont, $textBrush, $tx, [single]($cy - 10 * $zoom))
  $w1 = $g.MeasureString($e[1], $listFont).Width
  $g.DrawString($e[2], $descFont, $dimBrush, [single]($tx + $w1 + (10 * $zoom)), [single]($cy - 9 * $zoom))
}

$g.Dispose()
$bmp.Save('d:\tauri\Less-Reader-Tauri\snapshot\07-annotated.png', [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
$img.Dispose()
Write-Output "saved ($bw x $bh)"
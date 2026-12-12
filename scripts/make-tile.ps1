# Draws gameart.jpg, an original tile (no game art is copied)
Add-Type -AssemblyName System.Drawing
$w, $h = 640, 360
$image = [System.Drawing.Bitmap]::new($w, $h)
$g = [System.Drawing.Graphics]::FromImage($image)
$g.SmoothingMode = 'AntiAlias'
$g.TextRenderingHint = 'AntiAliasGridFit'
function Color($r, $gr, $b) { [System.Drawing.Color]::FromArgb($r, $gr, $b) }
$area = [System.Drawing.Rectangle]::new(0, 0, $w, $h)
$g.FillRectangle([System.Drawing.Drawing2D.LinearGradientBrush]::new($area, (Color 8 40 32), (Color 22 92 70), 60), $area)
# a jade disc: a thick ring with a hole
$g.DrawEllipse([System.Drawing.Pen]::new((Color 110 196 160), 34), 245, 45, 150, 150)
$g.DrawEllipse([System.Drawing.Pen]::new((Color 214 180 108), 3), 222, 22, 196, 196)
$center = [System.Drawing.StringFormat]::new()
$center.Alignment = 'Center'
$font = [System.Drawing.Font]::new('Georgia', 46, [System.Drawing.FontStyle]::Bold, 'Pixel')
$small = [System.Drawing.Font]::new('Georgia', 20, [System.Drawing.FontStyle]::Regular, 'Pixel')
$g.DrawString('JADE EMPIRE', $font, [System.Drawing.Brushes]::White, [System.Drawing.RectangleF]::new(0, 242, $w, 60), $center)
$g.DrawString('SPECIAL EDITION', $small, [System.Drawing.SolidBrush]::new((Color 214 180 108)), [System.Drawing.RectangleF]::new(0, 300, $w, 30), $center)
$image.Save((Join-Path $PSScriptRoot '..\gameart.jpg'), [System.Drawing.Imaging.ImageFormat]::Jpeg)
$g.Dispose(); $image.Dispose()

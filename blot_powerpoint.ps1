$ErrorActionPreference = 'Stop'
$directory = $env:WB_PPTX_DIRECTORY
$copy = $env:WB_PPTX_COPY -eq '1'
$layout = Get-Content -LiteralPath (Join-Path $directory 'layout.json') -Raw -Encoding UTF8 | ConvertFrom-Json
$scale = [Math]::Min(0.75, 4000 / [Math]::Max($layout.width, $layout.height))

function RgbValue($hex) {
    $hex = ([string]$hex).TrimStart('#')
    return [Convert]::ToInt32($hex.Substring(0,2),16) + 256 * [Convert]::ToInt32($hex.Substring(2,2),16) + 65536 * [Convert]::ToInt32($hex.Substring(4,2),16)
}

function SetLine($line, $width, $pattern, $color) {
    if ($width -le 0) {
        $line.Visible = 0
        return
    }
    $line.Visible = -1
    $line.Weight = [single]($width * $scale)
    $line.ForeColor.RGB = RgbValue $color
    $line.DashStyle = switch ($pattern) { 'dashed' {4} 'dotted' {3} default {1} }
}

$powerpoint = New-Object -ComObject PowerPoint.Application
$deck = $null
try {
    $deck = $powerpoint.Presentations.Add(0)
    $deck.PageSetup.SlideWidth = [single][Math]::Max(72, $layout.width * $scale)
    $deck.PageSetup.SlideHeight = [single][Math]::Max(72, $layout.height * $scale)
    $slide = $deck.Slides.Add(1, 12)
    foreach ($obj in $layout.objects) {
        $x = [single]($obj.x * $scale)
        $y = [single]($obj.y * $scale)
        switch ($obj.kind) {
            'image' {
                $file = Join-Path $directory ('strip' + [int]$obj.index + '.png')
                $shape = $slide.Shapes.AddPicture($file, 0, -1, $x, $y, [single]($obj.width*$scale), [single]($obj.height*$scale))
                $shape.Name = 'Blot - ' + $obj.label
                if ($null -ne $obj.picture) {
                    $crop = $shape.PictureFormat.Crop
                    $crop.ShapeWidth = [single]($obj.width*$scale)
                    $crop.ShapeHeight = [single]($obj.height*$scale)
                    $crop.PictureWidth = [single]($obj.picture.width*$scale)
                    $crop.PictureHeight = [single]($obj.picture.height*$scale)
                    $crop.PictureOffsetX = [single](($obj.picture.x-$obj.x+($obj.picture.width-$obj.width)/2)*$scale)
                    $crop.PictureOffsetY = [single](($obj.picture.y-$obj.y+($obj.picture.height-$obj.height)/2)*$scale)
                    $crop.ShapeLeft = $x
                    $crop.ShapeTop = $y
                }
                if ($null -ne $obj.line) {
                    SetLine $shape.Line $obj.line.width $obj.line.pattern '000000'
                }
            }
            'text' {
                $width = [single](($obj.width + [Math]::Max(8, $obj.size*.55))*$scale)
                $height = [single]($obj.size*1.4*$scale)
                $left = switch ($obj.align) { 'right' {$x-$width} 'center' {$x-$width/2} default {$x} }
                $shape = $slide.Shapes.AddTextbox(1, [single]$left, [single]($y-$height/2), $width, $height)
                $shape.Name = 'Text - ' + $obj.text
                $tf = $shape.TextFrame
                $tf.MarginTop = $tf.MarginBottom = $tf.MarginLeft = $tf.MarginRight = 0
                $tf.WordWrap = 0
                $tf.AutoSize = 0
                $tf.VerticalAnchor = 3
                $range = $tf.TextRange
                $range.Text = [string]$obj.text
                $range.Font.Name = [string]$obj.family
                $range.Font.Size = [single]($obj.size*$scale)
                $range.Font.Bold = $(if ($obj.bold) {-1} else {0})
                $range.Font.Italic = $(if ($obj.italic) {-1} else {0})
                $range.Font.Color.RGB = RgbValue '17252a'
                $range.ParagraphFormat.Alignment = switch ($obj.align) { 'right' {3} 'center' {2} default {1} }
                $bounds = $shape.TextFrame2.TextRange
                $width = [single]([Math]::Max(1, $bounds.BoundWidth) + 0.75)
                $height = [single]([Math]::Max(1, $bounds.BoundHeight) + 0.75)
                $shape.Width = $width
                $shape.Height = $height
                $shape.Left = [single]$(switch ($obj.align) { 'right' {$x-$width} 'center' {$x-$width/2} default {$x} })
                $shape.Top = [single]($y-$height/2)
            }
            'border' {
                $shape = $slide.Shapes.AddShape(1, $x, $y, [single]($obj.width*$scale), [single]($obj.height*$scale))
                $shape.Name = 'Border - ' + $obj.label
                $shape.Fill.Visible = 0
                SetLine $shape.Line $obj.line.width $obj.line.pattern '000000'
            }
            'line' {
                if ($obj.width -gt 0) {
                    $shape = $slide.Shapes.AddLine($x, $y, [single]($obj.x2*$scale), [single]($obj.y2*$scale))
                    SetLine $shape.Line $obj.width $obj.pattern $obj.color
                }
            }
            'marker' {
                $size = [single]($obj.size*$scale)
                if ($obj.marker -eq 'triangle') {
                    $shape = $slide.Shapes.AddShape(7, [single]($x+$size*.1), [single]($y-$size/2), [single]($size*.8), $size)
                    $shape.Rotation = 270
                    $shape.Fill.ForeColor.RGB = 0
                } else {
                    $shape = $slide.Shapes.AddLine($x, $y, [single]($x+$size), $y)
                    if ($obj.marker -eq 'arrow') { $shape.Line.BeginArrowheadStyle = 2 }
                }
                SetLine $shape.Line $obj.stroke 'solid' '000000'
            }
        }
    }
    if ($copy) {
        try {
            if ($slide.Shapes.Count -gt 1) {
                $group = $slide.Shapes.Range().Group()
                $group.Name = 'WB blot layout'
                $group.Copy()
            } else {
                $slide.Shapes.Range().Copy()
            }
        } catch {
            throw ('WB_CLIPBOARD ' + $_.Exception.Message)
        }
    } else {
        $deck.SaveAs((Join-Path $directory 'layout.pptx'), 24)
    }
} finally {
    if ($null -ne $deck) {
        $deck.Saved = -1
        $deck.Close()
    }
}

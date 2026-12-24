const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { readPreviewText } = require('../src/utils/windowsOcr');

// Windows Server runners may lack the optional language component.
if (process.platform === 'win32') test('installed Windows OCR reads a synthetic JPEG on stdin', async t => {
    const fixture = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
        $ErrorActionPreference = 'Stop'
        try {
            $null = [Windows.Media.Ocr.OcrEngine,Windows.Foundation,ContentType=WindowsRuntime]
            if (![Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()) { exit 2 }
        } catch { exit 2 }
        Add-Type -AssemblyName System.Drawing
        $bitmap = [Drawing.Bitmap]::new(500, 150)
        $graphics = [Drawing.Graphics]::FromImage($bitmap)
        $graphics.Clear([Drawing.Color]::White)
        $graphics.DrawString('Total 42', [Drawing.Font]::new('Arial', 46), [Drawing.Brushes]::Black, 20, 20)
        $stream = [IO.MemoryStream]::new()
        $bitmap.Save($stream, [Drawing.Imaging.ImageFormat]::Jpeg)
        [Console]::Write([Convert]::ToBase64String($stream.ToArray()))
    `], { windowsHide: true, encoding: 'utf8', timeout: 15000 });
    if (fixture.status === 2) return t.skip('Windows OCR unavailable on this runner');
    assert.equal(fixture.status, 0, fixture.stderr);
    assert.match(await readPreviewText(fixture.stdout, AbortSignal.timeout(15000)), /42/);
});

test('OCR refuses to start without Windows or after cancellation', async () => {
    await assert.rejects(async () => readPreviewText('synthetic', AbortSignal.abort()));
});
